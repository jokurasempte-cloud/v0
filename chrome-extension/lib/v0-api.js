// v0 Platform API calls made with the user's API key: spend, remaining balance and stopping chats.
// Sending the credit-limit message does NOT use this key; see lib/web-send.js.

const V1 = 'https://api.v0.dev/v1'
const V2 = 'https://api.v0.dev/v2'
const DAY_MS = 86_400_000
const MAX_USAGE_PAGES = 30
const MAX_CHAT_PAGES = 5
const CONCURRENCY = 4
const STOP_WAIT_MS = 45_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const enc = encodeURIComponent

async function call(key, method, url, body) {
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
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

export function validateKeyFormat(key) {
  if (typeof key !== 'string') return 'Anahtar metin olmalı.'
  const trimmed = key.trim()
  if (trimmed.length < 8) return 'Anahtar çok kısa.'
  if (trimmed.length > 512) return 'Anahtar çok uzun.'
  if (/\s/.test(trimmed)) return 'Anahtarda boşluk olamaz.'
  return null
}

/** Resolves to null when v0 accepts the key, otherwise to an error message. */
export async function testKey(key) {
  try {
    const query = new URLSearchParams({ startDate: new Date(Date.now() - DAY_MS).toISOString(), limit: '1' })
    const result = await call(key, 'GET', `${V1}/reports/usage?${query}`)
    if (result.ok) return null
    if (result.status === 401 || result.status === 403) return 'v0 bu anahtarı reddetti (geçersiz ya da yetkisiz).'
    return `v0 API ${result.status} döndü: ${result.text.slice(0, 160)}`
  } catch (error) {
    return `v0 API'ye ulaşılamadı: ${error.message}`
  }
}

function eventCost(event) {
  const value = event.totalCost ?? event.creditsCost?.charged ?? event.creditsCost?.total ?? 0
  return Number(value) || 0
}

/** Total spend of every usage event in the last 24 hours, across all chats. */
export async function dayTotal(key) {
  const since = Date.now() - DAY_MS
  const events = []
  let cursor
  for (let page = 0; page < MAX_USAGE_PAGES; page++) {
    const query = new URLSearchParams(cursor ? { cursor } : { startDate: new Date(since).toISOString(), limit: '100' })
    const result = await call(key, 'GET', `${V1}/reports/usage?${query}`)
    if (!result.ok) throw apiError('Harcama okunamadı', result)
    events.push(...(result.data?.data || []))
    cursor = result.data?.pagination?.nextCursor
    if (!result.data?.pagination?.hasMore || !cursor) break
  }
  const recent = events.filter((event) => !event.createdAt || Date.parse(event.createdAt) >= since)
  return { total: recent.reduce((sum, event) => sum + eventCost(event), 0), events: recent.length }
}

/** All-time remaining balance: plan credits left this cycle plus purchased on-demand credits. */
export async function getBalance(key) {
  const result = await call(key, 'GET', `${V1}/user/billing`)
  if (!result.ok) throw apiError('Kalan kredi okunamadı', result)
  const body = result.data || {}
  if (body.billingType === 'legacy') {
    const remaining = Number(body.data?.remaining ?? 0)
    return { type: 'legacy', remaining, planRemaining: remaining, planTotal: Number(body.data?.limit ?? 0), onDemand: 0, resetsAt: body.data?.reset ?? null }
  }
  const data = body.data || {}
  const planRemaining = Number(data.balance?.remaining ?? 0)
  const onDemand = Number(data.onDemand?.balance ?? 0)
  return {
    type: 'token',
    plan: data.plan || null,
    remaining: planRemaining + onDemand,
    planRemaining,
    planTotal: Number(data.balance?.total ?? 0),
    onDemand,
    resetsAt: data.billingCycle?.end ?? null,
  }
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

async function listChatsUpdatedSince(key, since) {
  const chats = []
  let cursor
  for (let page = 0; page < MAX_CHAT_PAGES; page++) {
    const query = new URLSearchParams({ limit: '100', orderBy: 'updatedAt', orderDirection: 'desc' })
    if (cursor) query.set('cursor', cursor)
    const result = await call(key, 'GET', `${V2}/chats?${query}`)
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

async function recentMessages(key, chatId) {
  const result = await call(key, 'GET', `${V2}/chats/${enc(chatId)}/messages?limit=10`)
  if (!result.ok) throw apiError('Mesajlar okunamadı', result)
  return result.data?.messages || []
}

const generating = (messages) => messages.filter((m) => m.role === 'assistant' && m.finishReason == null)
const modelOf = (messages) => messages.find((m) => m.role === 'assistant' && m.usage?.model)?.usage.model || null

async function stopMessage(key, chatId, messageId) {
  const result = await call(key, 'POST', `${V2}/chats/${enc(chatId)}/messages/${enc(messageId)}/stop`)
  // 409: the message already finished between listing and stopping.
  if (!result.ok && result.status !== 409) throw apiError('Durdurulamadı', result)
}

async function waitUntilFinished(key, chatId, messageIds) {
  const deadline = Date.now() + STOP_WAIT_MS
  while (Date.now() < deadline) {
    const messages = await recentMessages(key, chatId)
    if (!messages.some((m) => messageIds.includes(m.id) && m.finishReason == null)) return true
    await sleep(2000)
  }
  return false
}

/** Stops every generating chat updated in the last 24 hours and waits until each stop lands. */
export async function haltAllChats(key) {
  const chats = await listChatsUpdatedSince(key, Date.now() - DAY_MS)
  const scanned = await mapLimit(chats, async (chat) => {
    try {
      const messages = await recentMessages(key, chat.id)
      return { chat, running: generating(messages), model: modelOf(messages), error: null }
    } catch (error) {
      return { chat, running: [], model: null, error: error.message }
    }
  })
  const targets = scanned.filter((entry) => entry.running.length)
  const halted = await mapLimit(targets, async ({ chat, running, model }) => {
    const ids = running.map((m) => m.id)
    const entry = { id: chat.id, title: chat.title || null, model, stopped: false, error: null }
    try {
      for (const id of ids) await stopMessage(key, chat.id, id)
      entry.stopped = await waitUntilFinished(key, chat.id, ids)
      if (!entry.stopped) entry.error = 'Durdurma 45 sn içinde tamamlanmadı.'
    } catch (error) {
      entry.error = error.message
    }
    return entry
  })
  return { scannedChats: scanned.length, scanErrors: scanned.filter((entry) => entry.error).length, chats: halted }
}
