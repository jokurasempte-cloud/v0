import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { ClaudeSession, CLAUDE_CONFIG_DIR, CLAUDE_WORKDIR, stopBackgroundDaemon } from './claude-session.mjs'
import { exchangeLog } from './exchange-log.mjs'
import { readListening, resetBridge } from './bridge.mjs'
import { readCreditStatus, readCreditStop } from './credit-guard.mjs'
import { clearSavedKey, keyInfo, keyVersion, saveKey, testKey, validateKeyFormat } from './v0-key.mjs'
import { handleCountTokens, handleMessages, handleModels, sendAnthropicError } from './router.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const envFile = path.join(root, '.env.development.local')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const require = createRequire(import.meta.url)
const PORT = Number(process.env.PORT || 3000)
const ROUTER_TOKEN = `local-${randomBytes(18).toString('hex')}`
const ROUTER_URL = `http://127.0.0.1:${PORT}`

const STATIC_FILES = {
  '/': { file: path.join(root, 'public', 'index.html'), type: 'text/html; charset=utf-8' },
  '/app.js': { file: path.join(root, 'public', 'app.js'), type: 'text/javascript; charset=utf-8' },
  '/styles.css': { file: path.join(root, 'public', 'styles.css'), type: 'text/css; charset=utf-8' },
  '/vendor/xterm.js': { file: require.resolve('@xterm/xterm/lib/xterm.js'), type: 'text/javascript; charset=utf-8' },
  '/vendor/xterm.css': { file: require.resolve('@xterm/xterm/css/xterm.css'), type: 'text/css; charset=utf-8' },
  '/vendor/addon-fit.js': { file: require.resolve('@xterm/addon-fit/lib/addon-fit.js'), type: 'text/javascript; charset=utf-8' },
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
}

const session = new ClaudeSession({ routerUrl: ROUTER_URL, routerToken: ROUTER_TOKEN })

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('Body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function readJsonBody(req, limit = 60 * 1024 * 1024) {
  return JSON.parse((await readRawBody(req, limit)).toString('utf8') || '{}')
}

// Pasted/dropped files from the browser terminal. Claude Code turns a pasted path to a
// .png/.jpg/.gif/.webp file into an [Image #N] attachment, like a drag-and-drop in a local terminal.
const UPLOAD_DIR = path.join(CLAUDE_CONFIG_DIR, 'uploads')
const UPLOAD_LIMIT = 30 * 1024 * 1024
const IMAGE_EXTENSIONS = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' }

function uploadFileName(requested, contentType) {
  let base = path.basename(requested || '').replace(/[^\w.-]+/g, '_').replace(/^[._-]+/, '').slice(-80)
  const imageExtension = IMAGE_EXTENSIONS[contentType]
  if (!base) base = imageExtension ? 'pasted-image' : 'file'
  if (imageExtension && !/\.(png|jpe?g|gif|webp)$/i.test(base)) base = `${base.replace(/\.[^.]*$/, '')}${imageExtension}`
  return `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}-${base}`
}

async function handleUpload(req, res, url) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Yöntem desteklenmiyor.' })
  let data
  try {
    data = await readRawBody(req, UPLOAD_LIMIT)
  } catch {
    return sendJson(res, 413, { error: `Dosya çok büyük (en fazla ${UPLOAD_LIMIT / 1024 / 1024} MB).` })
  }
  if (!data.length) return sendJson(res, 400, { error: 'Dosya boş.' })
  const contentType = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  const file = path.join(UPLOAD_DIR, uploadFileName(url.searchParams.get('name'), contentType))
  mkdirSync(UPLOAD_DIR, { recursive: true })
  writeFileSync(file, data, { mode: 0o600 })
  console.log(`[router] upload saved: ${file} (${data.length} bytes)`)
  sendJson(res, 200, { path: file, size: data.length })
}

function isRouterAuthorized(req) {
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, '')
  return bearer === ROUTER_TOKEN || req.headers['x-api-key'] === ROUTER_TOKEN
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json', ...SECURITY_HEADERS })
  res.end(JSON.stringify(data))
}

function publicState() {
  return {
    workdir: CLAUDE_WORKDIR,
    routerUrl: ROUTER_URL,
    claudeRunning: session.running,
    listeningUntil: readListening(),
    credit: creditState(),
  }
}

function creditState() {
  const status = readCreditStatus() || {}
  const stop = readCreditStop()
  return {
    enabled: !!status.enabled,
    chatId: status.chatId ?? null,
    total: status.total ?? null,
    limit: status.limit ?? null,
    stopAt: status.stopAt ?? null,
    pollSeconds: status.pollSeconds ?? null,
    error: status.error ?? null,
    checkedAt: status.checkedAt ?? null,
    stopped: !!stop,
    stopFile: stop ? 'MUSTREAD.md' : null,
    key: keyInfo(),
  }
}

let lastStateSignature = null
setInterval(() => {
  const credit = readCreditStatus()
  const signature = JSON.stringify([readListening(), credit?.checkedAt, credit?.error, keyVersion(), !!readCreditStop()])
  if (signature === lastStateSignature) return
  lastStateSignature = signature
  broadcast(eventSockets, { type: 'state', state: publicState() })
}, 1000).unref()

async function handleKeyRequest(req, res) {
  if (req.method === 'DELETE') {
    clearSavedKey()
    return sendJson(res, 200, { ok: true, credit: creditState() })
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Yöntem desteklenmiyor.' })
  if (!req.headers['content-type']?.startsWith('application/json')) {
    return sendJson(res, 415, { error: 'JSON gönderilmeli.' })
  }
  let body
  try {
    body = await readJsonBody(req, 4096)
  } catch {
    return sendJson(res, 400, { error: 'Geçersiz istek.' })
  }
  const formatError = validateKeyFormat(body.key)
  if (formatError) return sendJson(res, 400, { error: formatError })
  const key = body.key.trim()
  const testError = await testKey(key)
  if (testError) return sendJson(res, 400, { error: testError })
  saveKey(key)
  console.log(`[router] v0 API key updated from the UI (…${key.slice(-4)})`)
  sendJson(res, 200, { ok: true, credit: creditState() })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')

  if (url.pathname === '/api/hello' && (req.method === 'HEAD' || req.method === 'GET')) {
    res.writeHead(200, { 'content-type': 'application/json', ...SECURITY_HEADERS })
    res.end(req.method === 'GET' ? '{"message":"hello"}' : undefined)
    return
  }

  if (url.pathname === '/api/credit' && req.method === 'GET') return sendJson(res, 200, creditState())
  if (url.pathname === '/api/v0-key') return handleKeyRequest(req, res)
  if (url.pathname === '/api/upload') return handleUpload(req, res, url)

  if (url.pathname.startsWith('/v1/')) {
    if (!isRouterAuthorized(req)) {
      sendAnthropicError(res, 401, 'Invalid router token', 'authentication_error')
      return
    }
    const modelsMatch = url.pathname.match(/^\/v1\/models(?:\/([^/]+))?$/)
    if (modelsMatch && req.method === 'GET') return handleModels(res, modelsMatch[1])
    if (req.method !== 'POST') {
      sendAnthropicError(res, 404, `Not found: ${url.pathname}`, 'not_found_error')
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      sendAnthropicError(res, 400, error.message)
      return
    }
    if (url.pathname === '/v1/messages') return handleMessages(req, res, body)
    if (url.pathname === '/v1/messages/count_tokens') return handleCountTokens(res, body)
    sendAnthropicError(res, 404, `Not found: ${url.pathname}`, 'not_found_error')
    return
  }

  const rawMatch = url.pathname.match(/^\/api\/exchanges\/([\w-]+)\/raw$/)
  if (rawMatch && req.method === 'GET') {
    const exchange = exchangeLog.get(rawMatch[1])
    if (!exchange) return sendJson(res, 404, { error: 'not found' })
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', ...SECURITY_HEADERS })
    res.end(JSON.stringify(exchange.raw, null, 2))
    return
  }

  const asset = STATIC_FILES[url.pathname]
  if (asset && req.method === 'GET') {
    res.writeHead(200, {
      'content-type': asset.type,
      'content-length': statSync(asset.file).size,
      'cache-control': 'no-cache',
      ...SECURITY_HEADERS,
    })
    res.end(readFileSync(asset.file))
    return
  }

  res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS })
  res.end('Not found')
})

const terminalSockets = new WebSocketServer({ noServer: true })
const eventSockets = new WebSocketServer({ noServer: true })

function broadcast(wss, message) {
  const payload = JSON.stringify(message)
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(payload)
  }
}

session.on('data', (data) => broadcast(terminalSockets, { type: 'output', data }))
session.on('exit', (code) => {
  broadcast(terminalSockets, { type: 'exit', code })
  broadcast(eventSockets, { type: 'state', state: publicState() })
})
session.on('reset', () => broadcast(terminalSockets, { type: 'reset' }))
session.on('start', () => broadcast(eventSockets, { type: 'state', state: publicState() }))

terminalSockets.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'replay', data: session.buffer, running: session.running }))

  socket.on('message', (raw) => {
    let message
    try {
      message = JSON.parse(raw.toString())
    } catch {
      return
    }
    switch (message.type) {
      case 'hello':
        if (!session.running && session.exitCode === null) {
          session.ensureStarted(message.cols, message.rows)
        } else {
          session.resize(message.cols, message.rows)
        }
        break
      case 'input':
        if (typeof message.data === 'string') session.write(message.data)
        break
      case 'resize':
        session.resize(message.cols, message.rows)
        break
      case 'restart':
        session.restart()
        break
    }
  })
})

exchangeLog.on('update', (exchange) => broadcast(eventSockets, { type: 'exchange', exchange }))
exchangeLog.on('reset', () => broadcast(eventSockets, { type: 'snapshot', exchanges: exchangeLog.exchanges }))

eventSockets.on('connection', (socket) => {
  socket.send(JSON.stringify({ type: 'state', state: publicState() }))
  socket.send(JSON.stringify({ type: 'snapshot', exchanges: exchangeLog.exchanges }))

  socket.on('message', (raw) => {
    let message
    try {
      message = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (message.type === 'reply' && typeof message.text === 'string') {
      exchangeLog.submitReply(message.id, message.text)
    } else if (message.type === 'clear') {
      exchangeLog.clear()
    }
  })
})

server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://localhost')
  const target = pathname === '/ws/terminal' ? terminalSockets : pathname === '/ws/events' ? eventSockets : null
  if (!target) {
    socket.destroy()
    return
  }
  target.handleUpgrade(req, socket, head, (ws) => target.emit('connection', ws, req))
})

function shutdown(signal) {
  session.kill()
  const stopped = stopBackgroundDaemon()
  if (stopped) console.log(`[router] ${signal}: background daemon: ${stopped}`)
  process.exit(0)
}
process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))

const leftoverDaemon = stopBackgroundDaemon()
if (leftoverDaemon) console.log(`[router] leftover background daemon (stale router token): ${leftoverDaemon}`)

resetBridge()
if (!process.env.BRIDGE_DIR) {
  const creditGuard = spawn(process.execPath, [path.join(root, 'server', 'credit-guard.mjs')], { stdio: 'inherit' })
  process.once('exit', () => creditGuard.kill())
}
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[router] Claude Code terminal + Anthropic router on http://localhost:${PORT}`)
  console.log(`[router] Claude Code -> ANTHROPIC_BASE_URL=${ROUTER_URL}`)
  console.log('[router] model = v0 (answer with: node server/bridge-cli.mjs wait)')
})
