// Background service worker. Every 5 seconds it reads the last 24 hours of v0 spend and the
// all-time remaining balance with the saved API key. When the spend reaches the credit limit it
// stops every generating v0 chat (v0 API v2) and then sends each stopped chat the credit-limit
// message through v0.app's own send request (lib/web-send.js), worded for the chosen .ZIP or
// GITHUB option.
import { DEFAULT_STOP_AT, effectiveStopAt, inRange, MAX_STOP_AT, MIN_STOP_AT } from './lib/limits.js'
import { normalizeMode, renderMessage } from './lib/messages.js'
import { dayTotal, getBalance, haltAllChats, testKey, validateKeyFormat } from './lib/v0-api.js'
import { sendThroughV0App, validateTemplate } from './lib/web-send.js'

const ALARM = 'kredi-kontrol'
const CHECK_EVERY_MS = 5_000
const DAY_MS = 86_400_000

const store = chrome.storage.local
const get = async (keys) => store.get(keys)

// Chrome alarms fire at most every 30 s, so a 5 s timer loop does the checking. Each check calls
// extension APIs, which keeps the service worker awake; the 30 s alarm only restarts the loop if
// Chrome has put the worker to sleep anyway.
let loopTimer = null

function startLoop() {
  if (loopTimer) return
  const tick = async () => {
    await check().catch(() => {})
    loopTimer = setTimeout(tick, CHECK_EVERY_MS)
  }
  loopTimer = setTimeout(tick, 0)
}

function setupAlarm() {
  chrome.alarms.create(ALARM, { periodInMinutes: 0.5, delayInMinutes: 0.5 })
  startLoop()
}
chrome.runtime.onInstalled.addListener(setupAlarm)
chrome.runtime.onStartup.addListener(setupAlarm)
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) startLoop()
})
startLoop()

async function getStopAt() {
  const { stopAt } = await get('stopAt')
  return effectiveStopAt(stopAt)
}

async function setStatus(update) {
  const { status } = await get('status')
  await store.set({ status: { ...(status || {}), ...update, checkedAt: new Date().toISOString() } })
}

async function updateBadge() {
  const { stop, run } = await get(['stop', 'run'])
  const busy = run && !run.finishedAt
  await chrome.action.setBadgeBackgroundColor({ color: stop ? '#f2555a' : '#f5a524' })
  await chrome.action.setBadgeText({ text: busy ? '…' : stop ? 'DUR' : '' })
}

// A long halt keeps the service worker alive by making a cheap extension call every 20 s.
async function keepAlive(work) {
  const timer = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000)
  try {
    return await work()
  } finally {
    clearInterval(timer)
  }
}

let running = null

/** Stops every generating chat, then sends each stopped one the credit-limit message. */
function haltAndNotify(reason) {
  if (running) return running
  running = keepAlive(async () => {
    const { apiKey, backupMode, template } = await get(['apiKey', 'backupMode', 'template'])
    const run = { reason, startedAt: new Date().toISOString(), phase: 'halting', mode: normalizeMode(backupMode), chats: [] }
    const save = async () => {
      await store.set({ run: structuredClone(run) })
      await updateBadge()
    }
    await save()
    try {
      if (!apiKey) throw new Error('API anahtarı yok.')
      const halt = await haltAllChats(apiKey)
      run.scannedChats = halt.scannedChats
      run.scanErrors = halt.scanErrors
      run.chats = halt.chats.map((chat) => ({ ...chat, sent: false, sendError: null }))
      run.phase = 'sending'
      await save()

      const message = renderMessage(run.mode, await getStopAt())
      const templateProblem = validateTemplate(template)
      for (const chat of run.chats) {
        if (!chat.stopped) continue
        if (templateProblem) {
          chat.sendError = 'Gönderim kalıbı yok: v0.app\'te herhangi bir sohbete bir kez normal mesaj gönder.'
          continue
        }
        try {
          await sendThroughV0App(template, chat.id, message)
          chat.sent = true
          chat.sentAt = new Date().toISOString()
        } catch (error) {
          chat.sendError = error.message
        }
        await save()
        await new Promise((resolve) => setTimeout(resolve, 1500))
      }
    } catch (error) {
      run.error = error.message
    }
    run.phase = 'done'
    run.finishedAt = new Date().toISOString()
    await save()
    return run
  }).finally(() => {
    running = null
  })
  return running
}

let checking = null

function check() {
  if (!checking) checking = doCheck().finally(() => (checking = null))
  return checking
}

async function doCheck() {
  const { apiKey, stop, dismissedAt } = await get(['apiKey', 'stop', 'dismissedAt'])
  if (!apiKey) {
    await setStatus({ enabled: false, error: null, total: null, events: null, balance: null, balanceError: null })
    return updateBadge()
  }
  try {
    const [day, balance] = await Promise.all([
      dayTotal(apiKey),
      getBalance(apiKey).then(
        (value) => ({ value }),
        (error) => ({ error: error.message }),
      ),
    ])
    const stopAt = await getStopAt()
    await setStatus({
      enabled: true,
      error: null,
      total: day.total,
      events: day.events,
      balance: balance.value ?? null,
      balanceError: balance.error ?? null,
    })
    const dismissed = Number.isFinite(Date.parse(dismissedAt)) && Date.now() - Date.parse(dismissedAt) < DAY_MS
    if (stop && day.total < stopAt) {
      await store.remove('stop')
    } else if (!stop && day.total >= stopAt && !dismissed) {
      await store.set({ stop: { at: new Date().toISOString(), total: day.total, stopAt } })
      haltAndNotify('limit')
    }
  } catch (error) {
    await setStatus({ error: error.message })
  }
  await updateBadge()
}

function parseStopAt(input) {
  const value = typeof input === 'string' ? Number(input.replace(',', '.')) : Number(input)
  if (input === null || input === '' || !Number.isFinite(value)) return { error: 'Geçerli bir tutar gir.' }
  const rounded = Math.round(value * 100) / 100
  if (!inRange(rounded)) return { error: `Sınır $${MIN_STOP_AT.toFixed(2)} ile $${MAX_STOP_AT} arasında olmalı.` }
  return { value: rounded }
}

const handlers = {
  async saveKey({ key, mode }) {
    const formatError = validateKeyFormat(key)
    if (formatError) return { error: formatError }
    const apiError = await testKey(key.trim())
    if (apiError) return { error: apiError }
    // A new key can be a different account: start its spend, stop and history from scratch.
    await store.remove(['stop', 'dismissedAt', 'run', 'status'])
    await store.set({ apiKey: key.trim(), backupMode: normalizeMode(mode) })
    check()
    return { ok: true }
  },
  async clearKey() {
    await store.remove(['apiKey', 'stop', 'dismissedAt', 'status'])
    check()
    return { ok: true }
  },
  async setMode({ mode }) {
    await store.set({ backupMode: normalizeMode(mode) })
    return { ok: true }
  },
  async saveLimit({ value }) {
    const parsed = parseStopAt(value)
    if (parsed.error) return { error: parsed.error }
    await store.set({ stopAt: parsed.value })
    check()
    return { ok: true, stopAt: parsed.value }
  },
  async resetLimit() {
    await store.remove('stopAt')
    check()
    return { ok: true, stopAt: DEFAULT_STOP_AT }
  },
  async haltNow() {
    const { apiKey } = await get('apiKey')
    if (!apiKey) return { error: 'Önce API anahtarını kaydet.' }
    if (running) return { error: 'Durdurma zaten sürüyor.' }
    haltAndNotify('manual')
    return { ok: true }
  },
  async resetStop() {
    await store.remove('stop')
    await store.set({ dismissedAt: new Date().toISOString() })
    await updateBadge()
    return { ok: true }
  },
  async checkNow() {
    await check()
    return { ok: true }
  },
  async clearTemplate() {
    await store.remove('template')
    return { ok: true }
  },
  async templateLearned({ template }, sender) {
    if (!sender.url?.startsWith('https://v0.app/')) return { error: 'Yalnızca v0.app.' }
    if (validateTemplate(template)) return { error: validateTemplate(template) }
    await store.set({ template })
    return { ok: true }
  },
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type]
  if (!handler) return false
  handler(message, sender).then(sendResponse, (error) => sendResponse({ error: error.message }))
  return true
})
