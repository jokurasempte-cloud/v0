#!/usr/bin/env node
// Drives one interactive Claude Code session through the same script, either as a local PTY
// (reference install) or through the app's /ws/terminal websocket (our app).
//
//   node comparison/drive.mjs pty --workdir DIR --out FILE -- <claude binary> [args...]
//   node comparison/drive.mjs ws  --url ws://127.0.0.1:3001/ws/terminal --workdir DIR --out FILE
//
// Script: accept startup dialogs, send PROMPT, wait until DONE_FILE exists and the screen
// settles, linger for post-turn background calls, optionally send --then LINE, then /exit.
// Optional flags: --prompt TEXT, --done FILE (relative to --workdir), --then LINE, --timeout MS.
import { existsSync, writeFileSync, appendFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const [mode, ...rest] = process.argv.slice(2)
const sep = rest.indexOf('--')
const flagList = sep === -1 ? rest : rest.slice(0, sep)
const command = sep === -1 ? [] : rest.slice(sep + 1)
const flags = {}
for (let i = 0; i < flagList.length; i += 2) flags[flagList[i].replace(/^--/, '')] = flagList[i + 1]

const PROMPT =
  flags.prompt ||
  "Create a file named hello.py that prints 'Hello from Claude Code', then run it with python3 and tell me the output."
const DONE_FILE = path.join(flags.workdir, flags.done || 'hello.py')
const OUT = flags.out
const COLS = 120
const ROWS = 40
const TURN_TIMEOUT_MS = Number(flags.timeout || 20 * 60_000)

writeFileSync(OUT, '')
let screen = ''
let lastOutputAt = Date.now()
const t0 = Date.now()
const log = (message) => {
  const line = `[driver +${((Date.now() - t0) / 1000).toFixed(1)}s] ${message}`
  console.log(line)
  appendFileSync(`${OUT}.driver.log`, `${line}\n`)
}
writeFileSync(`${OUT}.driver.log`, '')

let write
function onOutput(data) {
  screen += data
  if (screen.length > 200_000) screen = screen.slice(-200_000)
  lastOutputAt = Date.now()
  appendFileSync(OUT, data)
}

const plain = () => screen.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// With --menus enter, selection prompts raised mid-turn (AskUserQuestion, plan approval, ...)
// are accepted with Enter once the screen has been idle for a while.
let menuScanFrom = 0
function answerMenus() {
  if (flags.menus !== 'enter' || !idleFor(3500)()) return
  const text = plain().slice(menuScanFrom).replace(/\s+/g, '')
  if (!/Entertoselect|Entertoconfirm|Doyouwanttoproceed\?|Wouldyouliketoproceed\?/i.test(text)) return
  menuScanFrom = plain().length
  log('menu: Enter')
  write('\r')
}

async function waitFor(predicate, { timeout = 60_000, label }) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (predicate()) return true
    answerMenus()
    await sleep(250)
  }
  log(`timeout waiting for ${label}`)
  return false
}

const idleFor = (ms) => () => Date.now() - lastOutputAt >= ms

// The TUI positions words with cursor moves instead of spaces, so match on whitespace-free text.
const DIALOGS = [
  { name: 'apikey', pattern: /DoyouwanttousethisAPIkey\?/, keys: ['\x1b[A', '\r'], label: 'custom API key -> Yes' },
  { name: 'bypass', pattern: /Yes,Iaccept/, keys: ['\x1b[B', '\r'], label: 'bypass permissions -> Yes, I accept' },
  { name: 'trust', pattern: /trust(this|thefilesinthis)folder/i, keys: ['\r'], label: 'trust folder -> Enter' },
]

async function handleDialogs(durationMs) {
  const end = Date.now() + durationMs
  let scanFrom = 0
  const handled = new Set()
  while (Date.now() < end) {
    await sleep(500)
    if (!idleFor(1200)()) continue
    const text = plain().slice(scanFrom).replace(/\s+/g, '')
    const dialog = DIALOGS.find((candidate) => !handled.has(candidate.name) && candidate.pattern.test(text))
    if (dialog) {
      handled.add(dialog.name)
      log(`dialog: ${dialog.label}`)
      scanFrom = plain().length
      for (const key of dialog.keys) {
        write(key)
        await sleep(300)
      }
      continue
    }
    if (Date.now() - t0 > 6000 && idleFor(3000)()) return
  }
}

async function typeLine(text) {
  for (const char of text) {
    write(char)
    await sleep(4)
  }
  await sleep(400)
  write('\r')
}

async function run() {
  log(`mode=${mode} prompt=${JSON.stringify(PROMPT)}`)
  await handleDialogs(30_000)
  log('startup settled, sending prompt')
  await typeLine(PROMPT)
  const turnStart = Date.now()
  await waitFor(() => existsSync(DONE_FILE), { timeout: TURN_TIMEOUT_MS, label: DONE_FILE })
  log(`${path.basename(DONE_FILE)} exists=${existsSync(DONE_FILE)}`)
  await waitFor(() => Date.now() - turnStart > 15_000 && idleFor(10_000)(), { timeout: TURN_TIMEOUT_MS, label: 'turn idle' })
  log('turn settled, lingering 25s for post-turn background calls')
  await sleep(25_000)
  // Optional follow-up lines in the same session, separated by " ;; " (e.g. --then "/compact ;; What did you do?").
  // With --scan 1 each follow-up is followed by a single Esc (closes pickers/dialogs opened by
  // local-jsx commands; two quick presses would open the rewind menu instead) and an
  // epoch-stamped marker line is written, so recorded requests can be attributed.
  const scan = flags.scan === '1'
  for (const line of (flags.then || '').split(' ;; ').filter(Boolean)) {
    if (scan) appendFileSync(`${OUT}.markers.jsonl`, `${JSON.stringify({ at: Date.now(), line })}\n`)
    log(`sending follow-up ${JSON.stringify(line)}`)
    const followUpStart = Date.now()
    await typeLine(line)
    await waitFor(() => Date.now() - followUpStart > 15_000 && idleFor(10_000)(), { timeout: TURN_TIMEOUT_MS, label: 'follow-up idle' })
    log('follow-up settled, lingering 15s')
    if (scan) writeFileSync(`${OUT}.scan-${String(line).replace(/[^a-z0-9]+/gi, '_').slice(0, 40)}.txt`, plain().slice(-6000))
    await sleep(15_000)
    if (scan) {
      write('\x1b')
      await sleep(2500)
    }
  }
  log('sending /exit')
  await typeLine('/exit')
  await sleep(8000)
  writeFileSync(`${OUT}.screen.txt`, plain())
  log('done')
  process.exit(0)
}

if (mode === 'pty') {
  const pty = require('@lydell/node-pty')
  const [bin, ...binArgs] = command
  const proc = pty.spawn(bin, binArgs, { name: 'xterm-256color', cols: COLS, rows: ROWS, cwd: flags.workdir, env: process.env })
  proc.onData(onOutput)
  proc.onExit(({ exitCode }) => {
    log(`claude exited with ${exitCode}`)
    writeFileSync(`${OUT}.screen.txt`, plain())
    process.exit(0)
  })
  write = (data) => proc.write(data)
  run()
} else if (mode === 'ws') {
  const { WebSocket } = require('ws')
  const socket = new WebSocket(flags.url)
  write = (data) => socket.send(JSON.stringify({ type: 'input', data }))
  socket.on('open', () => {
    socket.send(JSON.stringify({ type: 'hello', cols: COLS, rows: ROWS }))
    run()
  })
  socket.on('message', (raw) => {
    const message = JSON.parse(raw.toString())
    if (message.type === 'replay' || message.type === 'output') onOutput(message.data || '')
    if (message.type === 'exit') {
      log(`claude exited with ${message.code}`)
      writeFileSync(`${OUT}.screen.txt`, plain())
      process.exit(0)
    }
  })
} else {
  console.log('usage: drive.mjs pty|ws ...')
  process.exit(1)
}
