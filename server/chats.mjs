// Stops v0 chats through the v0 Platform API v2 when the credit limit is hit.
//
// haltAllChats: lists every chat updated in the window, stops each assistant message that is still
// generating (finishReason null), waits until the stop lands, then sends the credit-limit message
// to that chat as a new request with the same model the chat was using (usage.model, e.g.
// anthropic/claude-opus-5.5), so the agent there wraps up instead of silently dying.
//
// stopNewGenerations: while the stop is active, stops any generation started afterwards, except
// the single reply to the credit-limit message each halted chat received.
import { currentKey, V0_API_V2_URL } from './v0-key.mjs'

const MAX_CHAT_PAGES = 5
const CONCURRENCY = 4
const STOP_WAIT_MS = 45_000
const CLOCK_SKEW_MS = 5_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const enc = encodeURIComponent

async function api(method, pathname, body) {
  const response = await fetch(`${V0_API_V2_URL}${pathname}`, {
    method,
    headers: { authorization: `Bearer ${currentKey()}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  })
  const text = await response.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {}
  return { ok: response.ok, status: response.status, data, text }
}

function apiError(label, result) {
  return new Error(`${label}: v0 API ${result.status} ${(result.text || '').slice(0, 160)}`)
}

async function mapLimit(items, fn) {
  const results = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker))
  return results
}

/** Chats the key can write to, updated at or after `since` (ms), newest first. */
export async function listChatsUpdatedSince(since) {
  const chats = []
  let cursor
  for (let page = 0; page < MAX_CHAT_PAGES; page++) {
    const query = new URLSearchParams({ limit: '100', orderBy: 'updatedAt', orderDirection: 'desc' })
    if (cursor) query.set('cursor', cursor)
    const result = await api('GET', `/chats?${query}`)
    if (!result.ok) throw apiError('Sohbetler listelenemedi', result)
    let reachedOlder = false
    for (const chat of result.data?.chats || []) {
      if (Date.parse(chat.updatedAt || chat.createdAt) < since) {
        reachedOlder = true
        break
      }
      if (chat.writePermission) chats.push(chat)
    }
    cursor = result.data?.cursor
    if (reachedOlder || !cursor) break
  }
  return chats
}

async function recentMessages(chatId, limit = 10) {
  const result = await api('GET', `/chats/${enc(chatId)}/messages?limit=${limit}`)
  if (!result.ok) throw apiError('Mesajlar okunamadı', result)
  return result.data?.messages || []
}

const generating = (messages) => messages.filter((m) => m.role === 'assistant' && m.finishReason == null)
const modelOf = (messages) => messages.find((m) => m.role === 'assistant' && m.usage?.model)?.usage.model || null

async function stopMessage(chatId, messageId) {
  const result = await api('POST', `/chats/${enc(chatId)}/messages/${enc(messageId)}/stop`)
  // 409: the message already finished between listing and stopping.
  if (!result.ok && result.status !== 409) throw apiError('Durdurulamadı', result)
}

async function waitUntilFinished(chatId, messageIds) {
  const deadline = Date.now() + STOP_WAIT_MS
  while (Date.now() < deadline) {
    const messages = await recentMessages(chatId)
    if (!messages.some((m) => messageIds.includes(m.id) && m.finishReason == null)) return true
    await sleep(2000)
  }
  return false
}

async function sendMessage(chatId, message, modelId) {
  const body = { message }
  if (modelId) body.modelConfiguration = { modelId }
  const result = await api('POST', `/chats/${enc(chatId)}/messages/async`, body)
  if (!result.ok) throw apiError('Mesaj gönderilemedi', result)
  return result.data?.messageId || null
}

function mostCommon(values) {
  const counts = new Map()
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || null
}

async function scan(chats) {
  return mapLimit(chats, async (chat) => {
    try {
      const messages = await recentMessages(chat.id)
      return { chat, running: generating(messages), model: modelOf(messages), error: null }
    } catch (error) {
      return { chat, running: [], model: null, error: error.message }
    }
  })
}

/** Read-only preview of what haltAllChats would touch. */
export async function previewChats(since) {
  const scanned = await scan(await listChatsUpdatedSince(since))
  return scanned.map(({ chat, running, model, error }) => ({
    id: chat.id,
    title: chat.title || null,
    updatedAt: chat.updatedAt,
    generating: running.map((m) => m.id),
    model,
    error,
  }))
}

/**
 * Stops every generating chat updated since `since` and, when `message` is given, sends it to each
 * of them with that chat's own model. Returns a summary that is saved into stop.json.
 */
export async function haltAllChats({ since, message }) {
  const scanned = await scan(await listChatsUpdatedSince(since))
  const targets = scanned.filter((entry) => entry.running.length)
  const fallbackModel = process.env.V0_CHAT_MESSAGE_MODEL || mostCommon(targets.map((t) => t.model).filter(Boolean))

  const chats = await mapLimit(targets, async ({ chat, running, model }) => {
    const ids = running.map((m) => m.id)
    const entry = { id: chat.id, title: chat.title || null, stoppedMessageIds: ids, model: model || fallbackModel || null, stopped: false, notified: false, error: null }
    try {
      for (const id of ids) await stopMessage(chat.id, id)
      entry.stopped = await waitUntilFinished(chat.id, ids)
      if (message) {
        if (!entry.stopped) throw new Error('Durdurma 45 sn içinde tamamlanmadı; mesaj gönderilmedi.')
        entry.sentAt = new Date().toISOString()
        entry.queuedMessageId = await sendMessage(chat.id, message, entry.model)
        entry.notified = true
      }
    } catch (error) {
      entry.error = error.message
    }
    return entry
  })

  return {
    at: new Date().toISOString(),
    scannedChats: scanned.length,
    scanErrors: scanned.filter((entry) => entry.error).length,
    chats,
  }
}

/**
 * Stops generations started while the credit stop is active. `halt` is the summary returned by
 * haltAllChats; it is updated in place with the reply each notified chat is allowed to finish.
 * Returns the number of generations stopped.
 */
export async function stopNewGenerations({ since, halt }) {
  const allowed = new Map((halt?.chats || []).filter((c) => c.notified).map((c) => [c.id, c]))
  const scanned = await scan(await listChatsUpdatedSince(since))
  let stoppedCount = 0
  for (const { chat, running } of scanned) {
    const allow = allowed.get(chat.id)
    for (const message of running) {
      if (allow) {
        if (message.id === allow.replyMessageId || message.id === allow.queuedMessageId) continue
        if (!allow.replyMessageId && Date.parse(message.createdAt) >= Date.parse(allow.sentAt) - CLOCK_SKEW_MS) {
          allow.replyMessageId = message.id
          continue
        }
      }
      try {
        await stopMessage(chat.id, message.id)
        stoppedCount++
      } catch (error) {
        console.log(`[credit-guard] ${chat.id} durdurulamadı: ${error.message}`)
      }
    }
  }
  return stoppedCount
}
