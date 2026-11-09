import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { anthropicId } from './anthropic-responder.mjs'

// File-based mailbox between the router and the v0 agent. The router drops each
// Claude Code request into pending/, the agent answers by writing replies/<id>.json.
// BRIDGE_DIR lets a second app instance (tests, scripts/verify-setup.mjs) use its own mailbox
// instead of resetting the main instance's one on start.
export const BRIDGE_DIR = process.env.BRIDGE_DIR
  ? path.resolve(process.env.BRIDGE_DIR)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.bridge')
export const PENDING_DIR = path.join(BRIDGE_DIR, 'pending')
export const REPLIES_DIR = path.join(BRIDGE_DIR, 'replies')

const LISTEN_FILE = path.join(BRIDGE_DIR, 'listening.json')

/** Marks that the v0 agent is actively answering until `minutes` from now. */
export function startListening(minutes) {
  ensureBridgeDirs()
  const until = Date.now() + minutes * 60_000
  writeAtomic(LISTEN_FILE, JSON.stringify({ until, minutes }))
  return until
}

/** Refills an active listen session to its full length, so it only ends after `minutes` without requests. */
export function extendListening() {
  try {
    const { until, minutes } = JSON.parse(readFileSync(LISTEN_FILE, 'utf8'))
    if (!(until > Date.now()) || !(minutes > 0)) return null
    const next = Date.now() + minutes * 60_000
    writeAtomic(LISTEN_FILE, JSON.stringify({ until: next, minutes }))
    return next
  } catch {
    return null
  }
}

export function stopListening() {
  rmSync(LISTEN_FILE, { force: true })
}

/** Returns the listen deadline (ms epoch) while a session is active, otherwise null. */
export function readListening() {
  try {
    const { until } = JSON.parse(readFileSync(LISTEN_FILE, 'utf8'))
    return until > Date.now() ? until : null
  } catch {
    return null
  }
}

export function ensureBridgeDirs() {
  mkdirSync(PENDING_DIR, { recursive: true })
  mkdirSync(REPLIES_DIR, { recursive: true })
}

export function resetBridge() {
  rmSync(PENDING_DIR, { recursive: true, force: true })
  rmSync(REPLIES_DIR, { recursive: true, force: true })
  ensureBridgeDirs()
}

function writeAtomic(file, data) {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, file)
}

export function writePending(id, payload) {
  ensureBridgeDirs()
  writeAtomic(path.join(PENDING_DIR, `${id}.json`), JSON.stringify(payload))
}

export function removePending(id) {
  rmSync(path.join(PENDING_DIR, `${id}.json`), { force: true })
  rmSync(path.join(REPLIES_DIR, `${id}.json`), { force: true })
}

/** Open requests that have not been answered yet (a reply may sit briefly until the router consumes it). */
export function listPending() {
  if (!existsSync(PENDING_DIR)) return []
  return readdirSync(PENDING_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -5))
    .filter((id) => !existsSync(path.join(REPLIES_DIR, `${id}.json`)))
}

export function readPending(id) {
  const file = path.join(PENDING_DIR, `${id}.json`)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function writeReply(id, content) {
  ensureBridgeDirs()
  writeAtomic(path.join(REPLIES_DIR, `${id}.json`), JSON.stringify({ content }))
}

export function takeReply(id) {
  const file = path.join(REPLIES_DIR, `${id}.json`)
  if (!existsSync(file)) return null
  const { content } = JSON.parse(readFileSync(file, 'utf8'))
  rmSync(file, { force: true })
  return content
}

function webSearchResults(results) {
  if (!Array.isArray(results)) return results
  return results.map((result) => ({
    type: 'web_search_result',
    title: String(result.title ?? result.url ?? ''),
    url: String(result.url ?? ''),
    encrypted_content: result.encrypted_content ?? '',
    page_age: result.page_age ?? null,
  }))
}

/**
 * Accepts a string, a block array, or `{ content }` and returns Anthropic-style output blocks.
 * Besides text / tool_use, server-side web search output is supported for Claude Code's WebSearch
 * tool: either raw `server_tool_use` + `web_search_tool_result` blocks, or the shorthand
 * `{ "type": "web_search", "query": "...", "results": [{ "title", "url", "page_age"? }] }`.
 */
export function normalizeReply(reply) {
  const raw = typeof reply === 'string' ? [{ type: 'text', text: reply }] : Array.isArray(reply) ? reply : reply?.content
  if (!Array.isArray(raw)) throw new Error('Reply must be a string, a block array, or { content: [...] }')
  let lastServerToolId = null
  return raw.flatMap((block) => {
    if (typeof block === 'string') return [{ type: 'text', text: block }]
    switch (block.type) {
      case 'text':
        return [{ type: 'text', text: String(block.text ?? '') }]
      case 'tool_use':
        if (!block.name) throw new Error('tool_use block needs a name')
        return [{ type: 'tool_use', id: block.id, name: block.name, input: block.input ?? {} }]
      case 'server_tool_use':
        lastServerToolId = block.id || anthropicId('srvtoolu')
        return [{ type: 'server_tool_use', id: lastServerToolId, name: block.name || 'web_search', input: block.input ?? {} }]
      case 'web_search_tool_result':
        return [
          {
            type: 'web_search_tool_result',
            tool_use_id: block.tool_use_id || lastServerToolId || anthropicId('srvtoolu'),
            content: webSearchResults(block.content ?? []),
          },
        ]
      case 'web_search': {
        const id = anthropicId('srvtoolu')
        return [
          { type: 'server_tool_use', id, name: 'web_search', input: { query: String(block.query ?? '') } },
          { type: 'web_search_tool_result', tool_use_id: id, content: webSearchResults(block.results ?? []) },
        ]
      }
      default:
        throw new Error(`Unsupported reply block type: ${block.type}`)
    }
  })
}
