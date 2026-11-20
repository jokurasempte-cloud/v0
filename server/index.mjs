import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readStatus, readStop } from './credit-guard.mjs'
import { clearStopAt, getChatOptions, parseStopAt, saveChatOptions, saveStopAt, stopAtInfo } from './settings.mjs'
import { clearSavedKey, keyInfo, PROJECT_DIR, saveKey, testKey, validateKeyFormat } from './v0-key.mjs'

const envFile = path.join(PROJECT_DIR, '.env.development.local')
if (existsSync(envFile)) process.loadEnvFile(envFile)

const PORT = Number(process.env.PORT || 3000)
const GUARD_SCRIPT = fileURLToPath(new URL('./credit-guard.mjs', import.meta.url))
const PUBLIC_DIR = path.join(PROJECT_DIR, 'public')

const STATIC_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cache-control': 'no-store',
}

function snapshot() {
  const limit = stopAtInfo()
  return { key: keyInfo(), guard: readStatus(), stopped: !!readStop(), stopAt: limit.stopAt, limit, chatOptions: getChatOptions() }
}

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > limit) {
        reject(new Error('İstek çok büyük.'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'))
      } catch {
        reject(new Error('Geçersiz JSON.'))
      }
    })
    req.on('error', reject)
  })
}

async function handleKey(req, res) {
  if (req.method === 'DELETE') {
    clearSavedKey()
    return sendJson(res, 200, snapshot())
  }
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Yöntem desteklenmiyor.' })
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    return sendJson(res, 400, { error: error.message })
  }
  const formatError = validateKeyFormat(body.key)
  if (formatError) return sendJson(res, 400, { error: formatError })
  const apiError = await testKey(body.key)
  if (apiError) return sendJson(res, 422, { error: apiError })
  saveKey(body.key)
  sendJson(res, 200, snapshot())
}

async function handleLimit(req, res) {
  if (req.method === 'DELETE') {
    clearStopAt()
    return sendJson(res, 200, snapshot())
  }
  if (req.method !== 'PUT' && req.method !== 'POST') return sendJson(res, 405, { error: 'Yöntem desteklenmiyor.' })
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    return sendJson(res, 400, { error: error.message })
  }
  const { value, error } = parseStopAt(body.stopAt)
  if (error) return sendJson(res, 400, { error })
  saveStopAt(value)
  sendJson(res, 200, snapshot())
}

async function handleChatOptions(req, res) {
  if (req.method !== 'PUT') return sendJson(res, 405, { error: 'Yöntem desteklenmiyor.' })
  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    return sendJson(res, 400, { error: error.message })
  }
  const { haltChats, notifyChats } = body
  if ((haltChats !== undefined && typeof haltChats !== 'boolean') || (notifyChats !== undefined && typeof notifyChats !== 'boolean')) {
    return sendJson(res, 400, { error: 'Seçenekler true ya da false olmalı.' })
  }
  saveChatOptions({ haltChats, notifyChats })
  sendJson(res, 200, snapshot())
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost')
  try {
    if (pathname === '/api/status' && req.method === 'GET') return sendJson(res, 200, snapshot())
    if (pathname === '/api/v0-key') return await handleKey(req, res)
    if (pathname === '/api/limit') return await handleLimit(req, res)
    if (pathname === '/api/chat-options') return await handleChatOptions(req, res)
    const file = STATIC_FILES[pathname]
    if (file && req.method === 'GET') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': file[1] })
      return res.end(readFileSync(path.join(PUBLIC_DIR, file[0])))
    }
    sendJson(res, 404, { error: 'Bulunamadı.' })
  } catch (error) {
    sendJson(res, 500, { error: error.message })
  }
})

let watcher = null
let shuttingDown = false

function startWatcher() {
  watcher = spawn(process.execPath, [GUARD_SCRIPT], { cwd: PROJECT_DIR, stdio: 'inherit' })
  watcher.on('exit', (code) => {
    watcher = null
    if (!shuttingDown && code !== 0) setTimeout(startWatcher, 5000)
  })
}

function shutdown() {
  shuttingDown = true
  watcher?.kill('SIGTERM')
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 2000).unref()
}

process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] v0 kredi koruması http://localhost:${PORT}`)
  startWatcher()
})
