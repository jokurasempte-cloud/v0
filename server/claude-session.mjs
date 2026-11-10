import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import path from 'node:path'
import pty from '@lydell/node-pty'

const require = createRequire(import.meta.url)
const CLAUDE_BIN = path.join(
  path.dirname(require.resolve('@anthropic-ai/claude-code/package.json')),
  'bin',
  'claude.exe',
)
const MAX_BUFFER = 400_000
const SECRET_ENV_KEYS = ['AI_GATEWAY_API_KEY', 'VERCEL_OIDC_TOKEN', 'ANTHROPIC_API_KEY']
export const STREAM_IDLE_TIMEOUT_MS = '3600000'

export const CLAUDE_WORKDIR = process.env.CLAUDE_WORKDIR || path.join(homedir(), 'claude-workspace')
export const CLAUDE_CONFIG_DIR = path.join(homedir(), '.claude-router')
// Extra CLI flags for the spawned session, e.g. "--model claude-opus-5-5 --effort high".
const CLAUDE_ARGS = (process.env.CLAUDE_ARGS || '').split(/\s+/).filter(Boolean)
// Every session runs in bypass-permissions mode (project decision), whatever CLAUDE_ARGS says.
// The flag is backed by settings.json (defaultMode + accepted warning), so the mode also survives
// a `claude --resume`, background sessions (/fork) and a terminal restart.
export const ALWAYS_ARGS = ['--dangerously-skip-permissions']

// Sessions start on the model and thinking level of the v0 chat that answers them
// (Claude Fable 5.2, High). A --model / --effort in CLAUDE_ARGS replaces the matching default.
export const DEFAULT_MODEL = 'claude-fable-5-2'
export const DEFAULT_EFFORT = 'high'

const hasFlag = (args, flag) => args.some((arg) => arg === flag || arg.startsWith(`${flag}=`))

export function claudeArgs(extra = CLAUDE_ARGS) {
  return [
    ...ALWAYS_ARGS.filter((flag) => !extra.includes(flag)),
    ...(hasFlag(extra, '--model') ? [] : ['--model', DEFAULT_MODEL]),
    ...(hasFlag(extra, '--effort') ? [] : ['--effort', DEFAULT_EFFORT]),
    ...extra,
  ]
}
// Lets a recording proxy sit between Claude Code and the router (see comparison/).
const CLAUDE_BASE_URL_OVERRIDE = process.env.CLAUDE_ROUTER_URL

export function prepareClaudeConfig() {
  mkdirSync(CLAUDE_WORKDIR, { recursive: true })
  mkdirSync(CLAUDE_CONFIG_DIR, { recursive: true })
  const configPath = path.join(CLAUDE_CONFIG_DIR, '.claude.json')
  let config = {}
  if (existsSync(configPath)) {
    try {
      config = JSON.parse(readFileSync(configPath, 'utf8'))
    } catch {}
  }
  config.hasCompletedOnboarding = true
  config.theme ??= 'dark'
  config.autoUpdates = false
  // Legacy location of the accepted bypass warning; Claude Code migrates it to
  // settings.skipDangerousModePermissionPrompt, which is written below as well.
  config.bypassPermissionsModeAccepted = true
  config.projects ??= {}
  config.projects[CLAUDE_WORKDIR] = {
    ...config.projects[CLAUDE_WORKDIR],
    hasTrustDialogAccepted: true,
    hasCompletedProjectOnboarding: true,
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
  prepareClaudeSettings()
}

// Sessions always start in bypass-permissions mode with the one-time warning dialog accepted.
// Auto mode stays disabled: it runs a separate "security monitor" model call before each risky
// tool use, which with v0 as the model would land in the bridge mailbox (and an empty answer
// blocks the tool).
function prepareClaudeSettings() {
  const settingsPath = path.join(CLAUDE_CONFIG_DIR, 'settings.json')
  let settings = {}
  if (existsSync(settingsPath)) {
    try {
      settings = JSON.parse(readFileSync(settingsPath, 'utf8'))
    } catch {}
  }
  const { disableBypassPermissionsMode, ...permissions } = settings.permissions ?? {}
  settings.permissions = { ...permissions, defaultMode: 'bypassPermissions', disableAutoMode: 'disable' }
  settings.skipDangerousModePermissionPrompt = true
  // Claude Code migrates .claude.json autoUpdates:false to this setting on first start.
  settings.env = { ...settings.env, DISABLE_AUTOUPDATER: '1' }
  const hooks = withoutHistoryHooks(settings.hooks ?? {})
  if (Object.keys(hooks).length) settings.hooks = hooks
  else delete settings.hooks
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
}

// The chat history is no longer pushed after every turn, only once at a credit stop
// (credit-guard.mjs --finalize). Older installs added a Stop/SessionEnd hook; it is removed here
// while the user's other hooks stay.
function withoutHistoryHooks(hooks) {
  const result = {}
  for (const [event, groups] of Object.entries(hooks)) {
    const kept = (groups ?? []).filter((group) => !group.hooks?.some((hook) => hook.command?.includes('history-sync.mjs')))
    if (kept.length) result[event] = kept
  }
  return result
}

export function claudeEnv({ routerUrl, routerToken }) {
  const env = { ...process.env }
  for (const key of SECRET_ENV_KEYS) delete env[key]
  // Claude Code refuses --dangerously-skip-permissions as root unless it is told it runs in a
  // sandbox; the app only runs inside the v0 workspace VM.
  if (process.getuid?.() === 0) env.IS_SANDBOX = '1'
  return {
    ...env,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
    CLAUDE_CONFIG_DIR,
    ANTHROPIC_BASE_URL: CLAUDE_BASE_URL_OVERRIDE || routerUrl,
    ANTHROPIC_AUTH_TOKEN: routerToken,
    // Only the updater is disabled: DISABLE_TELEMETRY / CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC would
    // also turn off session titles, the API preflight and feature-flagged tools (e.g. DesignSync),
    // making the session differ from a stock Claude Code install.
    DISABLE_AUTOUPDATER: '1',
    // The router pings while v0 writes a reply, but Claude Code's stream watchdog only counts the
    // first 30 consecutive pings (~5 min) and then aborts after this idle window (default 5 min).
    CLAUDE_STREAM_IDLE_TIMEOUT_MS: env.CLAUDE_STREAM_IDLE_TIMEOUT_MS || STREAM_IDLE_TIMEOUT_MS,
  }
}

/**
 * /fork and other background sessions start a `claude daemon run` supervisor (plus bg-pty-host
 * workers) that outlives the terminal session and keeps the ANTHROPIC_BASE_URL/token it was
 * spawned with. The router token is regenerated on every server start, so a supervisor left over
 * from a previous server process would only get 401s. Stopping it (and its workers) on server
 * start and shutdown keeps background sessions tied to the server that can answer them.
 */
export function stopBackgroundDaemon() {
  if (!existsSync(path.join(CLAUDE_CONFIG_DIR, 'daemon.lock'))) return null
  const env = { ...process.env, CLAUDE_CONFIG_DIR, DISABLE_AUTOUPDATER: '1' }
  for (const key of SECRET_ENV_KEYS) delete env[key]
  const result = spawnSync(CLAUDE_BIN, ['daemon', 'stop', '--any'], {
    env,
    cwd: existsSync(CLAUDE_WORKDIR) ? CLAUDE_WORKDIR : undefined,
    encoding: 'utf8',
    timeout: 15_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return (result.stdout || result.stderr || result.error?.message || '').trim().split('\n')[0]
}

export class ClaudeSession extends EventEmitter {
  constructor(options) {
    super()
    this.options = options
    this.proc = null
    this.buffer = ''
    this.cols = 100
    this.rows = 30
    this.exitCode = null
  }

  get running() {
    return this.proc !== null
  }

  ensureStarted(cols, rows) {
    if (cols && rows) {
      this.cols = cols
      this.rows = rows
    }
    if (this.proc) return
    prepareClaudeConfig()
    this.buffer = ''
    this.exitCode = null
    const proc = pty.spawn(CLAUDE_BIN, claudeArgs(), {
      name: 'xterm-256color',
      cols: this.cols,
      rows: this.rows,
      cwd: CLAUDE_WORKDIR,
      env: claudeEnv(this.options),
    })
    this.proc = proc
    proc.onData((data) => {
      this.buffer += data
      if (this.buffer.length > MAX_BUFFER) this.buffer = this.buffer.slice(-MAX_BUFFER)
      this.emit('data', data)
    })
    proc.onExit(({ exitCode }) => {
      if (this.proc !== proc) return
      this.proc = null
      this.exitCode = exitCode
      this.emit('exit', exitCode)
    })
    this.emit('start')
  }

  write(data) {
    this.proc?.write(data)
  }

  resize(cols, rows) {
    if (!cols || !rows) return
    this.cols = cols
    this.rows = rows
    try {
      this.proc?.resize(cols, rows)
    } catch {}
  }

  kill() {
    const proc = this.proc
    this.proc = null
    try {
      proc?.kill()
    } catch {}
  }

  restart() {
    const proc = this.proc
    this.proc = null
    if (proc) {
      try {
        proc.kill()
      } catch {}
    }
    this.emit('reset')
    this.ensureStarted()
  }
}
