#!/usr/bin/env node
// Transparent HTTP recorder that sits between Claude Code and its ANTHROPIC_BASE_URL.
// Every request/response pair (headers, JSON body, raw SSE stream, timings) is written to
// <out>/NNN-<path>.json with credentials redacted.
//
//   node comparison/recorder-proxy.mjs --port 4100 --upstream https://api.pateway.ai --out comparison/recordings/reference
import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, list) => {
    if (value.startsWith('--')) pairs.push([value.slice(2), list[index + 1]])
    return pairs
  }, []),
)
const PORT = Number(args.port || 4100)
const UPSTREAM = new URL(args.upstream || 'https://api.pateway.ai')
const OUT = path.resolve(args.out || 'recordings')
mkdirSync(OUT, { recursive: true })

const SECRET_HEADERS = new Set(['x-api-key', 'authorization', 'cookie', 'set-cookie', 'proxy-authorization'])
let seq = 0
const t0 = Date.now()

function redactHeaders(headers) {
  const result = {}
  for (const [key, value] of Object.entries(headers)) {
    result[key] = SECRET_HEADERS.has(key.toLowerCase()) ? `[redacted:${String(value).length} chars]` : value
  }
  return result
}

function parseMaybeJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function parseSse(text) {
  const events = []
  for (const chunk of text.split(/\n\n/)) {
    if (!chunk.trim()) continue
    let event = null
    const data = []
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    }
    events.push({ event, data: parseMaybeJson(data.join('\n')) })
  }
  return events
}

createServer((req, res) => {
  const id = ++seq
  const startedAt = Date.now()
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    const reqBody = Buffer.concat(chunks)
    const target = new URL(req.url, UPSTREAM)
    const headers = { ...req.headers, host: target.host }
    delete headers['accept-encoding']
    delete headers.connection
    headers['content-length'] = String(reqBody.length)
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest
    const upstream = send(target, { method: req.method, headers }, (upRes) => {
      const resChunks = []
      let firstByteMs = null
      const resHeaders = { ...upRes.headers }
      delete resHeaders['content-encoding']
      delete resHeaders['content-length']
      res.writeHead(upRes.statusCode, resHeaders)
      upRes.on('data', (chunk) => {
        firstByteMs ??= Date.now() - startedAt
        resChunks.push(chunk)
        res.write(chunk)
      })
      upRes.on('end', () => {
        res.end()
        const text = Buffer.concat(resChunks).toString('utf8')
        const isSse = String(upRes.headers['content-type'] || '').includes('event-stream')
        const record = {
          seq: id,
          startedAt,
          offsetMs: startedAt - t0,
          durationMs: Date.now() - startedAt,
          firstByteMs,
          request: {
            method: req.method,
            path: target.pathname + target.search,
            headers: redactHeaders(req.headers),
            body: parseMaybeJson(reqBody.toString('utf8')),
          },
          response: {
            status: upRes.statusCode,
            headers: redactHeaders(upRes.headers),
            sse: isSse ? parseSse(text) : undefined,
            body: isSse ? undefined : parseMaybeJson(text),
          },
        }
        const name = `${String(id).padStart(3, '0')}-${req.method}-${target.pathname.replace(/\W+/g, '_').replace(/^_|_$/g, '')}.json`
        writeFileSync(path.join(OUT, name), JSON.stringify(record, null, 2))
        console.log(`[recorder] #${id} ${req.method} ${target.pathname} -> ${upRes.statusCode} (${record.durationMs} ms)`)
      })
    })
    upstream.on('error', (error) => {
      console.log(`[recorder] #${id} upstream error: ${error.message}`)
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: error.message } }))
    })
    upstream.end(reqBody)
  })
}).listen(PORT, '127.0.0.1', () => console.log(`[recorder] :${PORT} -> ${UPSTREAM.origin}, writing ${OUT}`))
