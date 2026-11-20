#!/usr/bin/env node
// Watches how many v0 credits were spent in the last 24 hours (all chats) and, at the limit set on the
// preview screen (server/settings.mjs; default V0_CREDIT_STOP_AT or $4.20), stops
// v0's Bash tool: it writes .credit-guard/stop.json, kills the Bash commands that are running at
// that moment and server/bash-hook.sh then blocks every new one (git included; only cd, --status
// and --zip run) and prints server/stop-message.txt in its output. Nothing is saved to GitHub:
// the project is packed into yedekler/*.zip for the user to download instead.
// It also stops every generating v0 chat of the key's owner and sends each one
// server/chat-message.txt with the model that chat was using (server/chats.mjs). Both can be
// switched off on the preview screen.
//
//   node server/credit-guard.mjs            run the watcher (index.mjs spawns it; a second one exits)
//   node server/credit-guard.mjs --status   print the last check
//   node server/credit-guard.mjs --chats    list the chats a stop would halt (changes nothing)
//   node server/credit-guard.mjs --zip      pack the project into yedekler/<name>-<time>.zip
//   node server/credit-guard.mjs --reset    lift the stop and do not stop again for 24 hours
//
// Every V0_CREDIT_POLL_SECONDS (15) it reads GET /v1/reports/usage with the key from the preview
// screen (or V0_API_KEY) and sums every usage event of the last 24 hours across all chats. The
// window rolls, so the stop lifts on its own once the 24-hour total falls back under the limit.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { haltAllChats, previewChats, stopNewGenerations } from './chats.mjs'
import { getChatOptions, getStopAt, settingsVersion } from './settings.mjs'
import { currentKey, ensureStateDir, keyInfo, keyVersion, PROJECT_DIR, STATE_DIR, V0_API_URL } from './v0-key.mjs'

export const STOP_FILE = path.join(STATE_DIR, 'stop.json')
export const STATUS_FILE = path.join(STATE_DIR, 'status.json')
const LOCK_FILE = path.join(STATE_DIR, 'watcher.pid')
const DISMISSED_FILE = path.join(STATE_DIR, 'dismissed.json')
const HOOK_SCRIPT = path.join(PROJECT_DIR, 'server', 'bash-hook.sh')
const HOOK_NAME = 'v0-credit-guard.sh'
const MESSAGE_TEMPLATE = path.join(PROJECT_DIR, 'server', 'stop-message.txt')
const MESSAGE_FILE = path.join(STATE_DIR, 'stop-message.txt')
const CHAT_MESSAGE_TEMPLATE = path.join(PROJECT_DIR, 'server', 'chat-message.txt')

export const POLL_SECONDS = Number(process.env.V0_CREDIT_POLL_SECONDS || 15)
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
  ensureStateDir()
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2))
  renameSync(`${file}.tmp`, file)
}

export const BACKUP_DIR = path.join(PROJECT_DIR, 'yedekler')
// Dependencies, Git data, guard state and earlier backups stay out of the zip. .env* files are
// included on purpose: the zip stays in the gitignored yedekler/ folder and only the user downloads it.
const ZIP_EXCLUDES = [
  'node_modules/*',
  '*/node_modules/*',
  '.git/*',
  '.credit-guard/*',
  'yedekler/*',
  '.next/*',
  '*/.next/*',
  '.vercel/*',
]

export function createBackupZip() {
  mkdirSync(BACKUP_DIR, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = path.join(BACKUP_DIR, `${path.basename(PROJECT_DIR)}-${stamp}.zip`)
  const result = spawnSync('zip', ['-r', '-q', '-y', file, '.', '-x', ...ZIP_EXCLUDES], {
    cwd: PROJECT_DIR,
    encoding: 'utf8',
    timeout: 120_000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`zip exited with ${result.status}: ${result.stderr}`)
  return file
}

export const readStop = () => readJson(STOP_FILE)
export const readStatus = () => readJson(STATUS_FILE)

// Loader lines for every login bash. ~/.bashrc.d is sourced by ~/.bashrc; /etc/profile.d by
// /etc/profile (written with sudo when available). bash-hook.sh runs only once per shell.
export function installHook() {
  const loader = `# v0 kredi koruması (server/credit-guard.mjs kurar)\n[ -f "${HOOK_SCRIPT}" ] && . "${HOOK_SCRIPT}"\n`
  const userDir = path.join(os.homedir(), '.bashrc.d')
  try {
    mkdirSync(userDir, { recursive: true })
    writeFileSync(path.join(userDir, HOOK_NAME), loader)
  } catch (error) {
    console.log(`[credit-guard] ~/.bashrc.d hook failed: ${error.message}`)
  }
  const systemFile = `/etc/profile.d/${HOOK_NAME}`
  if (readFileSafe(systemFile) !== loader) {
    spawnSync('sudo', ['-n', 'tee', systemFile], { input: loader, stdio: ['pipe', 'ignore', 'ignore'], timeout: 5000 })
  }
}

function readFileSafe(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function processTable() {
  const table = new Map()
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, 'utf8')
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      const argv = readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0').filter(Boolean)
      table.set(Number(entry), { ppid, argv })
    } catch {}
  }
  return table
}

// Kills the Bash tool commands running at the moment of the stop: `bash -lc` children of the v0
// workspace runtime. Skips this server's own ancestry and any tree running git (no index.lock left).
function cutRunningCommands() {
  const table = processTable()
  const ancestors = new Set()
  for (let pid = process.pid; pid > 1 && !ancestors.has(pid); pid = table.get(pid)?.ppid ?? 0) ancestors.add(pid)
  const children = new Map()
  for (const [pid, { ppid }] of table) children.set(ppid, [...(children.get(ppid) || []), pid])
  const tree = (root) => [root, ...(children.get(root) || []).flatMap(tree)]

  const runtimes = [...table].filter(([, p]) => p.argv.some((arg) => arg.endsWith('runtime.cjs')) && p.argv.includes('serve'))
  const victims = []
  for (const [runtimePid] of runtimes) {
    for (const pid of children.get(runtimePid) || []) {
      const argv = table.get(pid)?.argv || []
      if (path.basename(argv[0] || '') !== 'bash' || !argv.some((arg) => /^-\w*c\w*$/.test(arg))) continue
      const members = tree(pid)
      if (members.some((member) => ancestors.has(member))) continue
      if (members.some((member) => (table.get(member)?.argv || []).some((arg) => path.basename(arg) === 'git'))) continue
      victims.push(...members.reverse())
    }
  }
  const signalAll = (signal) => {
    for (const pid of victims) {
      try {
        process.kill(pid, signal)
      } catch {}
    }
  }
  signalAll('SIGTERM')
  if (victims.length) setTimeout(() => signalAll('SIGKILL'), 2000).unref()
  return victims.length
}

async function usageEvents(params, { allPages }) {
  const events = []
  let cursor
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams(cursor ? { cursor } : params)
    const response = await fetch(`${V0_API_URL}/reports/usage?${query}`, {
      headers: { authorization: `Bearer ${currentKey()}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`v0 usage API ${response.status}: ${(await response.text()).slice(0, 200)}`)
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

async function dayTotal() {
  const since = Date.now() - DAY_MS
  const events = await usageEvents({ startDate: new Date(since).toISOString(), limit: '100' }, { allPages: true })
  const recent = events.filter((event) => !event.createdAt || Date.parse(event.createdAt) >= since)
  return { total: recent.reduce((sum, event) => sum + eventCost(event), 0), events: recent.length }
}

let lastStatus = readStatus() || {}

function setStatus(update) {
  lastStatus = {
    ...lastStatus,
    ...update,
    stopAt: getStopAt(),
    pollSeconds: POLL_SECONDS,
    stopped: !!readStop(),
    checkedAt: new Date().toISOString(),
  }
  writeJson(STATUS_FILE, lastStatus)
}

// bash-hook.sh prints this rendered copy, so the message always names the limit that was hit.
function renderStopMessage(stopAt) {
  const template = readFileSafe(MESSAGE_TEMPLATE)
  if (!template) return
  ensureStateDir()
  writeFileSync(MESSAGE_FILE, template.replaceAll('{{LIMIT}}', `$${stopAt.toFixed(2)}`))
}

// Merges into stop.json only while the same stop is still active, so a --reset or a lift that
// happened meanwhile is never undone.
function updateStop(at, update) {
  const stop = readStop()
  if (stop?.at !== at) return
  writeJson(STOP_FILE, { ...stop, ...update })
}

function summarizeHalt(halt) {
  const chats = halt.chats || []
  return {
    at: halt.at,
    scannedChats: halt.scannedChats,
    stopped: chats.filter((c) => c.stopped).length,
    notified: chats.filter((c) => c.notified).length,
    failed: chats.filter((c) => c.error).length,
    chats: chats.map(({ id, title, model, stopped, notified, error }) => ({ id, title, model, stopped, notified, error })),
  }
}

async function haltChats(stop) {
  const { haltChats: enabled, notifyChats } = getChatOptions()
  if (!enabled) return
  const template = notifyChats ? readFileSafe(CHAT_MESSAGE_TEMPLATE) : null
  const message = template ? template.replaceAll('{{LIMIT}}', `$${stop.stopAt.toFixed(2)}`) : null
  try {
    const halt = await haltAllChats({ since: Date.now() - DAY_MS, message })
    updateStop(stop.at, { halt })
    const summary = summarizeHalt(halt)
    setStatus({ lastHalt: summary })
    console.log(`[credit-guard] chats: ${summary.stopped} stopped, ${summary.notified} notified, ${summary.failed} failed`)
  } catch (error) {
    updateStop(stop.at, { halt: { at: new Date().toISOString(), error: error.message, chats: [] } })
    setStatus({ lastHalt: { at: new Date().toISOString(), error: error.message, chats: [] } })
    console.log(`[credit-guard] halting chats failed: ${error.message}`)
  }
}

// While stopped, generations started after the stop are cut too (except each halted chat's reply
// to the credit-limit message).
async function keepChatsStopped(stop) {
  if (!getChatOptions().haltChats || !stop.halt) return
  const halt = structuredClone(stop.halt)
  const since = Date.parse(stop.at) - 10 * 60_000
  const cut = await stopNewGenerations({ since, halt })
  updateStop(stop.at, { halt })
  if (cut) console.log(`[credit-guard] ${cut} new chat generation(s) stopped`)
}

export async function triggerStop(total) {
  const stopAt = getStopAt()
  renderStopMessage(stopAt)
  const stop = { total, stopAt, at: new Date().toISOString() }
  writeJson(STOP_FILE, stop)
  installHook()
  const cut = cutRunningCommands()
  console.log(`[credit-guard] last 24h spend $${total.toFixed(2)} reached $${stopAt.toFixed(2)}: Bash blocked, ${cut} running process(es) cut`)
  await haltChats(stop)
}

// A --reset keeps the guard from stopping again until 24 hours after the reset.
function dismissedNow() {
  const at = Date.parse(readJson(DISMISSED_FILE)?.at)
  return Number.isFinite(at) && Date.now() - at < DAY_MS
}

async function check() {
  if (!currentKey()) {
    setStatus({ enabled: false, error: null, total: null, events: null })
    return
  }
  const { total, events } = await dayTotal()
  const stopAt = getStopAt()
  const stop = readStop()
  if (stop && total < stopAt) {
    rmSync(STOP_FILE, { force: true })
    console.log(`[credit-guard] last 24h spend fell to $${total.toFixed(2)}: stop lifted`)
  } else if (!stop && total >= stopAt && !dismissedNow()) {
    setStatus({ total, events })
    await triggerStop(total)
  } else if (stop) {
    try {
      await keepChatsStopped(stop)
    } catch (error) {
      console.log(`[credit-guard] keeping chats stopped failed: ${error.message}`)
    }
  }
  setStatus({ enabled: true, error: null, total, events, window: '24h' })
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
  installHook()
  console.log(`[credit-guard] watching v0 credits: Bash stops at $${getStopAt().toFixed(2)}, every ${POLL_SECONDS}s`)

  let wake = null
  const versions = () => `${keyVersion()}:${settingsVersion()}`
  let seenKeyVersion = versions()
  setInterval(() => {
    const version = versions()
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
      const timer = setTimeout(resolve, POLL_SECONDS * 1000)
      wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    wake = null
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--status')) {
    console.log(JSON.stringify({ ...readStatus(), key: keyInfo(), stop: readStop() }, null, 2))
  } else if (process.argv.includes('--chats')) {
    previewChats(Date.now() - DAY_MS).then(
      (chats) => console.log(JSON.stringify({ options: getChatOptions(), chats }, null, 2)),
      (error) => {
        console.error(error.message)
        process.exit(1)
      },
    )
  } else if (process.argv.includes('--zip')) {
    try {
      const file = createBackupZip()
      console.log(`Proje yedeği hazır: ${file}`)
      console.log(`ShowArtifact ile göster: file_path="${file}", title="Proje yedeği (.zip)"`)
      console.log("GitHub'a hiçbir şey kaydetme: git commit/push, SyncGit veya publish_project kullanma.")
    } catch (error) {
      console.error(`Yedek oluşturulamadı: ${error.message}`)
      process.exit(1)
    }
  } else if (process.argv.includes('--reset')) {
    const stop = readStop()
    if (stop) writeJson(DISMISSED_FILE, { at: new Date().toISOString() })
    rmSync(STOP_FILE, { force: true })
    console.log(stop ? 'Stop lifted; the guard will not stop again for 24 hours.' : 'No active stop.')
  } else if (existsSync(HOOK_SCRIPT)) {
    run()
  } else {
    console.error(`${HOOK_SCRIPT} missing`)
    process.exit(1)
  }
}
