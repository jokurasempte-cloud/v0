#!/usr/bin/env node
// Watches how many v0 credits the active v0 chat has used and stops the Claude Code <-> v0
// conversation before it reaches the limit. Runs on its own (index.mjs spawns it), v0 does not poll.
//
//   node server/credit-guard.mjs              run the watcher (one instance; a second one exits)
//   node server/credit-guard.mjs --finalize   after a stop: push the chat history + MUSTREAD.md to main
//   node server/credit-guard.mjs --status     print the last check
//   node server/credit-guard.mjs --reset      clear a stop and never stop that chat again
//
// Every V0_CREDIT_POLL_SECONDS (15) it reads GET /v1/reports/usage of the v0 Platform API with the
// key saved from the preview UI (.bridge/v0-api-key, see v0-key.mjs) or V0_API_KEY, takes the chat
// that produced the newest usage event (or V0_CHAT_ID) and sums that chat's cost, so every new v0
// chat starts at 0. At V0_CREDIT_STOP_AT (V0_CREDIT_LIMIT - 0.8 = $4.20) it ends the listen session
// and answers every Claude Code request with a stop notice, so Claude Code halts at its next model
// call, after the running tool has finished. v0 then writes MUSTREAD.md and runs --finalize.
// Spent amounts are only kept in memory and in the local, gitignored status file for the preview
// panel: they never go into a commit, a stop notice or a log line.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BRIDGE_DIR, ensureBridgeDirs, listPending, stopListening, writeReply } from './bridge.mjs'
import { currentKey, keyInfo, keyVersion, V0_API_URL } from './v0-key.mjs'

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HISTORY_SCRIPT = fileURLToPath(new URL('./history-sync.mjs', import.meta.url))
export const MUSTREAD_FILE = path.join(PROJECT_DIR, 'MUSTREAD.md')
export const CREDIT_STOP_FILE = path.join(BRIDGE_DIR, 'credit-stop.json')
export const CREDIT_STATUS_FILE = path.join(BRIDGE_DIR, 'credit-status.json')
const LOCK_FILE = path.join(BRIDGE_DIR, 'credit-guard.pid')
const DISMISSED_FILE = path.join(BRIDGE_DIR, 'credit-dismissed.json')

const LIMIT = Number(process.env.V0_CREDIT_LIMIT || 5)
const STOP_AT = Number(process.env.V0_CREDIT_STOP_AT || LIMIT - 0.8)
export const POLL_SECONDS = Number(process.env.V0_CREDIT_POLL_SECONDS || 15)
const POLL_MS = POLL_SECONDS * 1000
const MAX_PAGES = 30
const DAY_MS = 86_400_000

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function writeJson(file, value) {
  ensureBridgeDirs()
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2))
  renameSync(`${file}.tmp`, file)
}

/** The active stop (`{ chatId, at }`) or null. */
export function readCreditStop() {
  return readJson(CREDIT_STOP_FILE)
}

/** Last check written by the watcher (shared with index.mjs for the UI). */
export function readCreditStatus() {
  return readJson(CREDIT_STATUS_FILE)
}

/** What Claude Code shows the user when the conversation was stopped. */
export function creditStopMessage() {
  return [
    'v0 kredi sınırına gelindi; konuşma güvenli bir noktada durduruldu.',
    'Bu sohbette yapılanlar ve yarım kalan işler MUSTREAD.md dosyasına yazılıp GitHub\'a (main) kaydediliyor.',
    '',
    'Devam etmek için yeni bir v0 sohbeti aç ve "MUSTREAD.md dosyasını oku, kaldığın yerden devam et" yaz.',
    'Yeni sohbet ilk krediyi harcadığında bu durdurma kendiliğinden kalkar.',
  ].join('\n')
}

/** What v0 has to do once it sees the stop (printed by bridge-cli wait/listen, exit 4). */
export const STOP_STEPS = [
  'CREDIT_STOP: v0 kredi eşiği aşıldı. Claude Code\'a cevap vermeyi ve yeni işe başlamayı bırak.',
  '1. Elindeki küçük adımı bitir (yarım dosya bırakma), yaptığın değişiklikleri commit et.',
  '2. MUSTREAD.md\'yi baştan yaz: sadece bu v0 sohbetinin çalışma günlüğü. "Yapılanlar" ve iş yarım kaldıysa',
  '   "Yapılacaklar" (sıradaki adım, açık sorunlar, dosyalar). Proje bittiyse "Yapılacaklar" yazma. Kredi tutarı yazma.',
  '3. node server/credit-guard.mjs --finalize   (Bash networkProviders ["github"]): sohbet geçmişi + MUSTREAD.md -> main.',
  '4. Kullanıcıya yeni bir v0 sohbeti açıp "MUSTREAD.md dosyasını oku, kaldığın yerden devam et" demesini söyle.',
].join('\n')

const apiKey = currentKey

async function usageEvents(params, { allPages }) {
  const events = []
  let cursor
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams(cursor ? { cursor } : params)
    const response = await fetch(`${V0_API_URL}/reports/usage?${query}`, {
      headers: { authorization: `Bearer ${apiKey()}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`usage API ${response.status}: ${(await response.text()).slice(0, 200)}`)
    const body = await response.json()
    events.push(...(body.data || []))
    cursor = body.pagination?.nextCursor
    if (!allPages || !body.pagination?.hasMore || !cursor) break
  }
  return events
}

function eventCost(event) {
  const value = event.totalCost ?? event.creditsCost?.charged ?? event.creditsCost?.total ?? 0
  return Number(value) || 0
}

async function activeChatId() {
  if (process.env.V0_CHAT_ID) return process.env.V0_CHAT_ID
  const recent = await usageEvents(
    { startDate: new Date(Date.now() - DAY_MS).toISOString(), limit: '20' },
    { allPages: false },
  )
  const newest = recent
    .filter((event) => event.chatId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
  return newest?.chatId ?? null
}

async function chatTotal(chatId) {
  const events = await usageEvents(
    { chatId, startDate: new Date(Date.now() - 89 * DAY_MS).toISOString(), limit: '100' },
    { allPages: true },
  )
  return events.reduce((sum, event) => sum + eventCost(event), 0)
}

function answerPendingWithStop() {
  const text = creditStopMessage()
  for (const id of listPending()) writeReply(id, [{ type: 'text', text }])
}

// With GITHUB_HISTORY_TOKEN the history can be pushed right away; otherwise --finalize (run by v0
// with GitHub access) pushes it.
function pushHistoryInBackground() {
  spawn(process.execPath, [HISTORY_SCRIPT, '--now', '--if-token'], { detached: true, stdio: 'ignore' }).unref()
}

let lastStatus = {}

function setStatus(update) {
  lastStatus = {
    ...lastStatus,
    ...update,
    limit: LIMIT,
    stopAt: STOP_AT,
    pollSeconds: POLL_SECONDS,
    keySource: keyInfo().source,
    checkedAt: new Date().toISOString(),
  }
  writeJson(CREDIT_STATUS_FILE, lastStatus)
}

async function check() {
  if (!apiKey()) {
    setStatus({
      enabled: false,
      error: 'v0 API anahtarı yok; kredi takibi kapalı. Önizlemedeki Kredi panelinden ekle.',
      chatId: null,
      total: null,
      stopped: !!readCreditStop(),
    })
    return
  }
  const chatId = await activeChatId()
  if (!chatId) {
    setStatus({ enabled: true, error: 'Son 24 saatte kullanım bulunamadı.', chatId: null, total: null })
    return
  }
  const total = await chatTotal(chatId)
  const stop = readCreditStop()
  if (stop && stop.chatId !== chatId && total < STOP_AT) {
    rmSync(CREDIT_STOP_FILE, { force: true })
    console.log(`[credit-guard] new v0 chat ${chatId}: stop lifted`)
  } else if (!stop && total >= STOP_AT && readJson(DISMISSED_FILE)?.chatId !== chatId) {
    writeJson(CREDIT_STOP_FILE, { chatId, at: new Date().toISOString() })
    stopListening()
    answerPendingWithStop()
    pushHistoryInBackground()
    console.log(`[credit-guard] chat ${chatId} reached the stop threshold: conversation stopped`)
  }
  setStatus({ enabled: true, error: null, chatId, total, stopped: !!readCreditStop() })
}

function acquireLock() {
  const owner = Number(readJson(LOCK_FILE)?.pid)
  if (owner && owner !== process.pid) {
    try {
      process.kill(owner, 0)
      return false
    } catch {}
  }
  writeJson(LOCK_FILE, { pid: process.pid })
  return true
}

async function run() {
  if (!acquireLock()) {
    console.log('[credit-guard] already running')
    return
  }
  const release = () => {
    if (readJson(LOCK_FILE)?.pid === process.pid) rmSync(LOCK_FILE, { force: true })
    process.exit(0)
  }
  process.once('SIGINT', release)
  process.once('SIGTERM', release)
  console.log(`[credit-guard] watching v0 credits: stop threshold $${STOP_AT} of $${LIMIT}, every ${POLL_SECONDS}s`)

  // A key saved from the preview UI cuts the current wait short so the new key is checked at once.
  let wake = null
  let seenKeyVersion = keyVersion()
  setInterval(() => {
    if (readCreditStop()) answerPendingWithStop()
    const version = keyVersion()
    if (version !== seenKeyVersion) {
      seenKeyVersion = version
      wake?.()
    }
  }, 1000)

  for (;;) {
    try {
      await check()
    } catch (error) {
      setStatus({ error: error.message })
      console.log(`[credit-guard] check failed: ${error.message}`)
    }
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, POLL_MS)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    wake = null
  }
}

function sh(cmd, args) {
  const result = spawnSync(cmd, args, { cwd: PROJECT_DIR, stdio: 'inherit', timeout: 180_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  return result.status === 0
}

// Pushes the Claude Code chat history (history/claude-code/) and MUSTREAD.md to main. Only the
// MUSTREAD.md path is committed here; v0 commits its own work before.
function finalize() {
  if (!existsSync(MUSTREAD_FILE)) {
    console.error('MUSTREAD.md yok: önce bu v0 sohbetinin çalışma günlüğünü yaz, sonra tekrar çalıştır.')
    process.exit(1)
  }
  const historyPushed = sh(process.execPath, [HISTORY_SCRIPT, '--now'])
  sh('git', ['add', '--', 'MUSTREAD.md'])
  const changed = spawnSync('git', ['diff', '--cached', '--quiet', '--', 'MUSTREAD.md'], { cwd: PROJECT_DIR }).status !== 0
  if (changed) sh('git', ['commit', '-q', '-m', 'MUSTREAD: work log at credit stop', '--', 'MUSTREAD.md'])
  const pushed = sh('git', ['pull', '--rebase', '--autostash', '-q', 'origin', 'main']) && sh('git', ['push', '-q', 'origin', 'HEAD:main'])
  console.log(`history: ${historyPushed ? 'pushed' : 'FAILED (see ~/.claude-router/history-sync/sync.log)'}`)
  console.log(`MUSTREAD.md: ${pushed ? 'pushed to main' : 'push FAILED'}`)
  process.exit(historyPushed && pushed ? 0 : 1)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--status')) {
    console.log(JSON.stringify({ ...readCreditStatus(), stop: readCreditStop() }, null, 2))
  } else if (process.argv.includes('--finalize')) {
    finalize()
  } else if (process.argv.includes('--reset')) {
    const stop = readCreditStop()
    if (stop) writeJson(DISMISSED_FILE, { chatId: stop.chatId })
    rmSync(CREDIT_STOP_FILE, { force: true })
    console.log(stop ? `Credit stop cleared; chat ${stop.chatId} will not be stopped again.` : 'No active credit stop.')
  } else {
    run()
  }
}
