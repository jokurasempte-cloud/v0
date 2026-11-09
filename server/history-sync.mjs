// Pushes Claude Code's conversation transcripts (history/claude-code/) and the files pasted into
// the browser terminal (history/uploads/) to GitHub on main, but only
// when the credit guard stopped a conversation: `credit-guard.mjs --finalize` runs it. There is no
// continuous sync any more; Claude Code has no history hook (see claude-session.mjs).
//
//   node server/history-sync.mjs --now              sync in the foreground and print the result
//   node server/history-sync.mjs --now --if-token   same, but only with GITHUB_HISTORY_TOKEN
//   node server/history-sync.mjs                    no-op (an old Stop hook of a running session)
//
// The sync works in its own sparse clone, never in the project checkout, so it cannot pick up or
// disturb uncommitted work. The workspace's GitHub credentials only exist inside v0's tool calls;
// with GITHUB_HISTORY_TOKEN (contents:write; process env or .env.development.local) the credit
// guard can push on its own right at the stop.
import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const PROJECT_DIR = path.resolve(path.dirname(SCRIPT), '..')
const CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude-router')
const TRANSCRIPTS_DIR = path.join(CLAUDE_CONFIG_DIR, 'projects')
const STATE_DIR = path.join(CLAUDE_CONFIG_DIR, 'history-sync')
const CLONE_DIR = path.join(STATE_DIR, 'repo')
const LOCK_FILE = path.join(STATE_DIR, 'lock')
export const HISTORY_PENDING_FILE = path.join(STATE_DIR, 'pending')
const LOG_FILE = path.join(STATE_DIR, 'sync.log')
const CUTOFF_FILE = path.join(STATE_DIR, 'cutoff')
const BRANCH = process.env.HISTORY_BRANCH || 'main'
const TARGET = 'history/claude-code'
// Files pasted or dropped into the browser terminal (server/index.mjs /api/upload).
const UPLOADS_DIR = path.join(CLAUDE_CONFIG_DIR, 'uploads')
const UPLOADS_TARGET = 'history/uploads'
const SYNC_PATHS = [TARGET, UPLOADS_TARGET]
const MIN_INTERVAL_MS = 20_000
const DRY_RUN = process.env.HISTORY_DRY_RUN === '1'

function log(message) {
  const line = `${new Date().toISOString()} ${message}\n`
  appendFileSync(LOG_FILE, line)
  if (process.argv.includes('--now')) process.stdout.write(line)
}

function readEnvFile() {
  const file = path.join(PROJECT_DIR, '.env.development.local')
  const values = {}
  if (!existsSync(file)) return values
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
    if (match) values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return values
}

const fileEnv = readEnvFile()
const token = process.env.GITHUB_HISTORY_TOKEN || fileEnv.GITHUB_HISTORY_TOKEN

// Transcripts contain raw tool output; any credential that shows up there is masked before it
// reaches GitHub (whose push protection would otherwise reject the whole push).
const secretValues = [...Object.entries(fileEnv), ...Object.entries(process.env)]
  .filter(([key, value]) => /TOKEN|SECRET|KEY|PASSWORD|PRIVATE|CREDENTIAL/i.test(key) && value && value.length >= 12)
  .map(([, value]) => value)
  .sort((a, b) => b.length - a.length)
const SECRET_PATTERNS = [
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\b(?:vck|vcp)_[A-Za-z0-9]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
]

function redact(text) {
  for (const value of secretValues) text = text.split(value).join('[REDACTED]')
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, '[REDACTED]')
  return text
}

function git(args, { cwd = CLONE_DIR, auth = false } = {}) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  // Without a token git falls back to whatever credentials the environment provides (inside a v0
  // tool call the workspace's GitHub access); outside one it fails with an auth error.
  if (auth && token) {
    // Passed through the environment so the token never appears in argv or .git/config.
    env.GIT_CONFIG_COUNT = '1'
    env.GIT_CONFIG_KEY_0 = 'http.extraHeader'
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
  }
  const result = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 120_000 })
  if (result.status !== 0) {
    const error = new Error(`git ${args[0]} failed: ${(result.stderr || result.error?.message || '').trim().split('\n').pop()}`)
    error.stderr = result.stderr || ''
    throw error
  }
  return result.stdout.trim()
}

function listTranscripts(dir, base = dir) {
  if (!existsSync(dir)) return []
  const files = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...listTranscripts(full, base))
    else if (entry.name.endsWith('.jsonl')) files.push(path.relative(base, full))
  }
  return files
}

function prepareClone() {
  const remote = git(['remote', 'get-url', 'origin'], { cwd: PROJECT_DIR })
  if (!existsSync(path.join(CLONE_DIR, '.git'))) {
    rmSync(CLONE_DIR, { recursive: true, force: true })
    git(
      ['clone', '--depth=1', '--single-branch', '--branch', BRANCH, '--filter=blob:none', '--sparse', remote, CLONE_DIR],
      { cwd: STATE_DIR, auth: true },
    )
  }
  git(['fetch', '--depth=1', 'origin', BRANCH], { auth: true })
  git(['reset', '--hard', 'FETCH_HEAD'])
  // Also run on existing clones, which were created when only the transcripts were synced.
  git(['sparse-checkout', 'set', ...SYNC_PATHS], { auth: true })
}

// After the history was purged from GitHub, `cutoff` holds the purge time and only transcript
// entries written after it are synced, so deleted conversations never come back.
function readCutoff() {
  try {
    const time = Date.parse(readFileSync(CUTOFF_FILE, 'utf8').trim())
    return Number.isFinite(time) ? time : null
  } catch {
    return null
  }
}

function entriesAfter(content, cutoff) {
  const kept = []
  // Entries without a timestamp (summaries, snapshots) follow the entry before them.
  let keep = false
  for (const line of content.split('\n')) {
    if (!line.trim()) continue
    try {
      const time = Date.parse(JSON.parse(line).timestamp)
      if (Number.isFinite(time)) keep = time >= cutoff
    } catch {}
    if (keep) kept.push(line)
  }
  return kept.length ? `${kept.join('\n')}\n` : ''
}

function copyTranscripts() {
  const cutoff = readCutoff()
  let count = 0
  for (const relative of listTranscripts(TRANSCRIPTS_DIR)) {
    const source = path.join(TRANSCRIPTS_DIR, relative)
    const target = path.join(CLONE_DIR, TARGET, relative)
    let content = readFileSync(source, 'utf8')
    if (cutoff !== null) content = entriesAfter(content, cutoff)
    if (!content) continue
    content = redact(content)
    count++
    mkdirSync(path.dirname(target), { recursive: true })
    if (!existsSync(target) || readFileSync(target, 'utf8') !== content) writeFileSync(target, content)
  }
  return count
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

function asText(data) {
  if (data.subarray(0, 8192).includes(0)) return null
  try {
    return utf8.decode(data)
  } catch {
    return null
  }
}

// Text uploads are masked like transcripts; binary files (images, PDFs, archives) are copied as is.
function copyUploads() {
  if (!existsSync(UPLOADS_DIR)) return 0
  const cutoff = readCutoff()
  let count = 0
  for (const entry of readdirSync(UPLOADS_DIR, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    const source = path.join(UPLOADS_DIR, entry.name)
    if (cutoff !== null && statSync(source).mtimeMs < cutoff) continue
    const data = readFileSync(source)
    const text = asText(data)
    const content = text === null ? data : Buffer.from(redact(text))
    const target = path.join(CLONE_DIR, UPLOADS_TARGET, entry.name)
    count++
    mkdirSync(path.dirname(target), { recursive: true })
    if (!existsSync(target) || !readFileSync(target).equals(content)) writeFileSync(target, content)
  }
  return count
}

function identity() {
  const read = (key, fallback) => {
    try {
      return git(['config', key], { cwd: PROJECT_DIR }) || fallback
    } catch {
      return fallback
    }
  }
  return ['-c', `user.name=${read('user.name', 'Claude Code history')}`, '-c', `user.email=${read('user.email', 'history@localhost')}`]
}

function syncOnce() {
  if (!existsSync(TRANSCRIPTS_DIR) && !existsSync(UPLOADS_DIR)) {
    log('skipped: no transcripts or uploads yet')
    return
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    prepareClone()
    const count = copyTranscripts()
    const uploads = copyUploads()
    if (!count && !uploads) {
      log('skipped: no transcript entries or uploads to sync')
      return
    }
    const summary = `${count} transcripts, ${uploads} uploads`
    git(['add', '--sparse', ...SYNC_PATHS])
    if (!git(['status', '--porcelain', '--', ...SYNC_PATHS])) {
      log(`up to date (${summary})`)
      return
    }
    git([...identity(), 'commit', '-q', '-m', `history: sync Claude Code transcripts and uploads (${summary})`])
    try {
      git(['push', ...(DRY_RUN ? ['--dry-run'] : []), 'origin', `HEAD:${BRANCH}`], { auth: true })
      log(`${DRY_RUN ? 'dry run: would push' : 'pushed'} ${summary} to ${BRANCH}`)
      return
    } catch (error) {
      // Someone else pushed in between: start again from the new tip.
      if (attempt === 3 || !/rejected|fetch first|non-fast-forward/.test(error.stderr)) throw error
    }
  }
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function acquireLock() {
  try {
    const fd = openSync(LOCK_FILE, 'wx')
    writeFileSync(fd, String(process.pid))
    closeSync(fd)
    return true
  } catch {
    const holder = Number(readFileSync(LOCK_FILE, 'utf8'))
    if (holder && processAlive(holder)) return false
    writeFileSync(LOCK_FILE, String(process.pid))
    return true
  }
}

// The pending flag means "transcripts changed since the last successful push". It survives a
// failed push; the exit code is then 1 and the next `--now` run (e.g. credit-guard --finalize) retries.
async function runWorker() {
  // A sync already running sees the flag again and goes another round.
  if (!acquireLock()) return
  try {
    while (existsSync(HISTORY_PENDING_FILE)) {
      rmSync(HISTORY_PENDING_FILE, { force: true })
      const started = Date.now()
      try {
        syncOnce()
      } catch (error) {
        writeFileSync(HISTORY_PENDING_FILE, '1')
        const auth = /could not read Username|Authentication failed|403|401/.test(error.stderr || error.message)
        log(`error: ${error.message}${auth ? ' (no GitHub access here: run credit-guard.mjs --finalize from a v0 tool call with GitHub access, or set GITHUB_HISTORY_TOKEN)' : ''}`)
        return
      }
      if (existsSync(HISTORY_PENDING_FILE)) {
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, MIN_INTERVAL_MS - (Date.now() - started))))
      }
    }
  } finally {
    rmSync(LOCK_FILE, { force: true })
  }
}

const wanted = process.argv.includes('--now') && (token || !process.argv.includes('--if-token'))
if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT && wanted) {
  mkdirSync(STATE_DIR, { recursive: true })
  if (existsSync(LOG_FILE) && statSync(LOG_FILE).size > 200_000) {
    copyFileSync(LOG_FILE, `${LOG_FILE}.old`)
    writeFileSync(LOG_FILE, '')
  }
  writeFileSync(HISTORY_PENDING_FILE, '1')
  await runWorker()
  if (existsSync(HISTORY_PENDING_FILE)) process.exitCode = 1
}
