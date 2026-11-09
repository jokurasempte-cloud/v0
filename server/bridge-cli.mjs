#!/usr/bin/env node
// v0-side tool for answering Claude Code requests that the router parked in .bridge/.
//
//   node server/bridge-cli.mjs listen [minutes=10]   start a listen session (UI shows "v0 dinliyor")
//   node server/bridge-cli.mjs stop                  end the listen session
//   node server/bridge-cli.mjs wait [seconds]        block until a request arrives, print it.
//                                                    Without seconds: waits until the listen session
//                                                    ends (max 540s per call). Exit 2 = timeout,
//                                                    exit 3 = listen session over,
//                                                    exit 4 = credit guard stopped the conversation.
//   node server/bridge-cli.mjs list                  list open requests
//   node server/bridge-cli.mjs show <id> [--history] [--tools] [--system] [--reminders]
//
// Nothing is clipped. The system prompt, tool definitions, system-reminders, context lists and a
// conversation's history are printed in full the first time each appears in a listen session
// (`listen` resets this), then only referenced. The flags force them in full again.
//   node server/bridge-cli.mjs reply <id> <file|->   answer with JSON blocks (or plain text)
//
// Reply JSON: [{"type":"text","text":"..."},{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]
// WebSearch side queries (request has the web_search server tool) answer with
//   [{"type":"web_search","query":"...","results":[{"title":"...","url":"..."}]},{"type":"text","text":"summary"}]
// `wait`/`show` print a HINT line for special requests (WebSearch, WebFetch, /compact, /btw, /recap,
// /insights, hook evaluator, forced tool, json_schema).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { readCreditStop, STOP_STEPS } from './credit-guard.mjs'
import {
  BRIDGE_DIR,
  extendListening,
  listPending,
  normalizeReply,
  readListening,
  readPending,
  startListening,
  stopListening,
  writeReply,
} from './bridge.mjs'

const MAX_WAIT_MS = 540_000

function remaining(until) {
  const seconds = Math.max(0, Math.round((until - Date.now()) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

let showReminders = false

// Like the real API, v0 has to read Claude Code's system prompt, tool definitions and reminders
// (CLAUDE.md, environment). They are re-sent unchanged on every request, so each distinct piece is
// printed in full the first time in a listen session and only referenced afterwards: it then stays
// in v0's context as cheap cache reads instead of being written again.
const SEEN_FILE = path.join(BRIDGE_DIR, 'seen.json')
let seen = new Set()

function loadSeen() {
  try {
    seen = new Set(JSON.parse(readFileSync(SEEN_FILE, 'utf8')))
  } catch {
    seen = new Set()
  }
}

function saveSeen() {
  if (existsSync(BRIDGE_DIR)) writeFileSync(SEEN_FILE, JSON.stringify([...seen]))
}

// Claude Code moves cache_control markers between requests; they are not content.
function stableJson(value) {
  return JSON.stringify(value, (key, inner) => (key === 'cache_control' ? undefined : inner))
}

function firstSight(kind, content) {
  const key = `${kind}:${createHash('sha1').update(content).digest('hex').slice(0, 16)}`
  if (seen.has(key)) return false
  seen.add(key)
  return true
}

function collapseReminders(text) {
  if (showReminders) return text
  return text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, (match) => {
    // Background agents report back through a reminder; its result is the actual content.
    const notification = match.match(/<task-notification>[\s\S]*?<\/task-notification>/)?.[0]
    if (notification) return `[background task notification]\n${notification}`
    if (firstSight('reminder', match)) return match
    const firstLine = match.replace('<system-reminder>', '').trim().split('\n')[0].slice(0, 100)
    return `[system-reminder: ${firstLine}…]`
  })
}

let requestTools = []

function isSubagent(body) {
  const first = Array.isArray(body.system) ? body.system[0]?.text : body.system
  return /cc_is_subagent=true/.test(first || '')
}

function loadedToolNames(messages) {
  const names = new Set()
  for (const message of messages) {
    if (!Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (block.type !== 'tool_result' || !Array.isArray(block.content)) continue
      for (const inner of block.content) if (inner.type === 'tool_reference') names.add(inner.tool_name)
    }
  }
  return names
}

function toolSignature(tool) {
  const props = Object.keys(tool.input_schema?.properties || {})
  const required = new Set(tool.input_schema?.required || [])
  return `${tool.name}(${props.map((p) => (required.has(p) ? p : `${p}?`)).join(', ')})`
}

function lastUserText(messages) {
  const last = messages.findLast((message) => message.role === 'user')
  if (!last) return ''
  if (typeof last.content === 'string') return last.content
  return last.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
}

/** Tells v0 how Claude Code expects special (non agent-loop) requests to be answered. */
export function requestHint(body) {
  const tools = body.tools || []
  const userText = lastUserText(body.messages || [])
  if (tools.some((tool) => /^web_search/.test(tool.type || ''))) {
    return 'WebSearch side query. Search the web yourself, then reply with [{"type":"web_search","query":"<query>","results":[{"title":"...","url":"..."}]},{"type":"text","text":"<brief summary citing the sources>"}]'
  }
  if (!tools.length && /Web page content:\n---/.test(userText)) {
    return 'WebFetch page processing. Answer the prompt after the page content using only that content. Plain text, no tools.'
  }
  if (/^CRITICAL: Respond with TEXT ONLY/m.test(userText)) {
    return '/compact summary. Reply with plain text only: <analysis>...</analysis> followed by <summary>...</summary> using the requested sections. Tool calls are rejected.'
  }
  if (/^<system-reminder>This is a side question from the user\./m.test(userText)) {
    return '/btw side question. Answer it directly in a single text reply; tool calls are denied and the main agent keeps running.'
  }
  if (/^The user stepped away and is coming back\. Recap/m.test(userText)) {
    return '/recap (away summary). Reply with plain text, under 40 words, 1-2 sentences, no markdown, no tools.'
  }
  if (!tools.length && /Analyze this Claude Code (?:session|usage data)|Claude Code usage insights report|Summarize this portion of a Claude Code session transcript/.test(userText)) {
    return '/insights side query. Reply with ONLY the JSON object the prompt describes (the transcript-portion summary is plain text). No tools.'
  }
  if (!tools.length && body.output_config?.format?.schema?.properties?.ok?.type === 'boolean') {
    return 'Hook evaluator (/goal stop condition or prompt hook). Judge the condition from the transcript and reply with ONLY JSON: {"ok":true|false,"reason":"<quoted evidence>"} (add "impossible":true if it can never hold). ok:false makes Claude keep working.'
  }
  if (body.tool_choice?.type === 'tool') return `Forced tool choice: the reply must call ${body.tool_choice.name}.`
  if (body.output_config?.format?.type === 'json_schema') return 'Structured output: reply with a single text block containing JSON that matches output_config.format.schema.'
  return null
}

// Images (pasted [Image #N], Read on an image) and PDFs arrive as base64 blocks. v0 cannot see them in
// text output, so each is written once to .bridge/media/ and referenced by path for v0 to open.
const MEDIA_DIR = path.join(BRIDGE_DIR, 'media')
const MEDIA_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

function describeMedia(block) {
  const source = block.source || {}
  if (source.type === 'url') return `[${block.type} url] ${source.url}`
  if (source.type === 'text') return `[${block.type} text]\n${source.data}`
  if (source.type !== 'base64' || typeof source.data !== 'string') return `[${block.type} ${source.type || 'unknown source'}]`
  const data = Buffer.from(source.data, 'base64')
  const extension = MEDIA_EXTENSIONS[source.media_type] || 'bin'
  const file = path.join(MEDIA_DIR, `${createHash('sha1').update(data).digest('hex').slice(0, 16)}.${extension}`)
  if (!existsSync(file)) {
    mkdirSync(MEDIA_DIR, { recursive: true })
    writeFileSync(file, data)
  }
  const title = block.title ? ` "${block.title}"` : ''
  return `[${block.type}${title} ${source.media_type}, ${Math.round(data.length / 1024)} KB] saved to ${path.resolve(file)} (open it with Read to see it)`
}

function contentToText(content) {
  if (typeof content === 'string') return collapseReminders(content)
  return (content || [])
    .map((block) => {
      switch (block.type) {
        case 'text':
          return collapseReminders(block.text)
        case 'tool_reference': {
          const tool = requestTools.find((candidate) => candidate.name === block.tool_name)
          return `[tool_reference] ${tool ? toolSignature(tool) : block.tool_name} (schema now loaded, see show --tools)`
        }
        case 'tool_use':
          return `[tool_use ${block.id}] ${block.name} ${JSON.stringify(block.input)}`
        case 'tool_result': {
          const body = typeof block.content === 'string' ? block.content : contentToText(block.content)
          return `[tool_result ${block.tool_use_id}${block.is_error ? ' ERROR' : ''}]\n${body}`
        }
        case 'thinking':
          return ''
        case 'image':
        case 'document':
          return describeMedia(block)
        default:
          return `[${block.type}]`
      }
    })
    .filter(Boolean)
    .join('\n')
}

// Long session-context lists that Claude Code re-sends in system messages. Each one is printed in
// full the first time; an identical re-send is collapsed to its item names. Live content (a
// coordinator SendMessage, plan-mode instructions, environment updates) is always printed in full.
const CONTEXT_SECTIONS = [
  { label: 'deferred tools', start: /^The following deferred tools are now available/, items: /^([A-Z]\w+)$/gm },
  { label: 'agent types', start: /^Available agent types for the Agent tool:/, items: /^- ([\w:-]+):/gm },
  { label: 'agent types', start: /^When you launch multiple agents/ },
  { label: 'skills', start: /^The following skills are available/ },
  { label: 'skills', start: /^- [\w:-]+: /, continues: 'skills', items: /^- ([\w:-]+):/gm },
  { label: 'bypass-permissions guidance', start: /^While bypass permissions mode is active:/ },
  { label: 'bypass-permissions guidance', start: /^You can do much of your work through the Bash tool/ },
]

function summarizeSystemText(text) {
  if (showReminders) return text
  const collapsed = new Map()
  const kept = []
  let previous = null
  for (const section of text.split(/\n\n/)) {
    const match = CONTEXT_SECTIONS.find(
      (candidate) => candidate.start.test(section) && (!candidate.continues || previous === candidate.continues),
    )
    previous = match?.label ?? null
    if (!match || firstSight('context', section)) {
      kept.push(section)
      continue
    }
    const names = collapsed.get(match.label) || []
    if (match.items) for (const item of section.matchAll(match.items)) names.push(item[1])
    collapsed.set(match.label, names)
  }
  if (collapsed.size) {
    const summary = [...collapsed].map(([label, names]) => (names.length ? `${label} (${names.join(', ')})` : label))
    kept.unshift(`[context re-sent unchanged, already shown: ${summary.join('; ')}. Use --reminders to show in full]`)
  }
  return kept.join('\n\n')
}

function printSystemPrompt(body, force) {
  const blocks = typeof body.system === 'string' ? [body.system] : (body.system || []).map((block) => block.text || '')
  const fresh = blocks.filter((text) => firstSight('system', text) || force)
  if (fresh.length) console.log(`\n--- system prompt (${fresh.length}/${blocks.length} blocks new) ---\n${fresh.join('\n\n')}`)
  else if (blocks.length) console.log(`(system prompt unchanged: ${blocks.length} blocks already shown in this listen session)`)
}

function printTools(loaded, force) {
  const lines = []
  let unchanged = 0
  for (const tool of requestTools) {
    const usable = !tool.defer_loading || loaded.has(tool.name)
    if (!firstSight(usable ? 'tool' : 'tool-deferred', JSON.stringify(tool)) && !force) {
      unchanged++
      continue
    }
    if (!tool.name || tool.type?.startsWith('web_search')) lines.push(`[server tool] ${tool.type} ${tool.name ?? ''}`)
    else if (!usable) lines.push(`${toolSignature(tool)}  [deferred: load with ToolSearch "select:${tool.name}"]`)
    else {
      lines.push(
        `## ${tool.name}${tool.defer_loading ? ' [deferred, loaded via ToolSearch]' : ''}\n${tool.description || ''}\ninput_schema: ${JSON.stringify(tool.input_schema)}`,
      )
    }
  }
  if (lines.length) console.log(`\n--- tools (${lines.length} new, ${unchanged} already shown) ---\n${lines.join('\n\n')}`)
  else if (requestTools.length) console.log(`(tools unchanged: ${requestTools.length} already shown in this listen session)`)
}

function printRequest(id, { history = false, tools = false, system = false } = {}) {
  const pending = readPending(id)
  if (!pending) {
    console.log(`No open request ${id}`)
    return
  }
  loadSeen()
  const { body } = pending
  const messages = body.messages || []
  requestTools = body.tools || []
  const loaded = loadedToolNames(messages)
  const deferred = requestTools.filter((tool) => tool.defer_loading && !loaded.has(tool.name)).length
  console.log(`=== request ${id}${isSubagent(body) ? ' [SUBAGENT]' : ''} ===`)
  console.log(
    `model: ${body.model} · messages: ${messages.length} · tools: ${requestTools.length}${deferred ? ` (${deferred} deferred)` : ''} · max_tokens: ${body.max_tokens}`,
  )
  if (isSubagent(body)) {
    const source = /spawned by a workflow orchestrat(or|ion)/.test(JSON.stringify(body.system)) ? 'Workflow tool' : 'Agent tool or forked skill'
    console.log(`NOTE: subagent request (${source}). It runs in parallel with the main loop; answer it by id.`)
  }
  const hint = requestHint(body)
  if (hint) console.log(`HINT: ${hint}`)
  printSystemPrompt(body, system)
  printTools(loaded, tools)
  // A conversation (main loop, each subagent, a post-/compact restart) is identified by its first
  // message. The first request of one in a listen session shows its whole history, so v0 sees what
  // the real API model would even when listening starts mid-conversation; later requests show only
  // what follows the last user turn, since v0 answered the turns before it.
  const newConversation = messages.length > 0 && firstSight('conversation', stableJson(messages[0]))
  const lastUser = messages.findLastIndex((message) => message.role === 'user')
  const start = history || newConversation ? 0 : Math.max(0, lastUser)
  if (start > 0) console.log(`\n(${start} earlier messages already seen, use --history)`)
  else if (newConversation && messages.length > 1) console.log(`\n(new conversation in this listen session: full history)`)
  for (const message of messages.slice(start)) {
    const text = contentToText(message.content)
    // Claude Code sometimes sends `role: "system"` with `content: []` (seen on stock too, e.g. /init).
    if (message.role === 'system' && !text.trim()) continue
    console.log(`\n--- ${message.role} ---\n${message.role === 'system' ? summarizeSystemText(text) : text}`)
  }
  saveSeen()
}

function readReplyInput(source) {
  const raw = source === '-' || !source ? readFileSync(0, 'utf8') : readFileSync(source, 'utf8')
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function exitOnCreditStop() {
  if (!readCreditStop()) return
  console.log(STOP_STEPS)
  process.exit(4)
}

const [command, ...args] = process.argv.slice(2)

switch (command) {
  case 'list': {
    const ids = listPending()
    if (ids.length === 0) console.log('No open requests.')
    for (const id of ids) {
      const { body, createdAt } = readPending(id) ?? {}
      console.log(
        `${id}  ${body?.model}  ${body?.messages?.length} msgs  ${new Date(createdAt).toISOString()}${body && isSubagent(body) ? '  [SUBAGENT]' : ''}`,
      )
    }
    break
  }
  case 'listen': {
    exitOnCreditStop()
    const minutes = Number(args[0] || 10)
    const until = startListening(minutes)
    rmSync(SEEN_FILE, { force: true })
    console.log(`Listening for ${minutes} min, until ${new Date(until).toISOString()}.`)
    break
  }
  case 'stop': {
    stopListening()
    console.log('Listen session ended.')
    break
  }
  case 'wait': {
    const listenUntil = readListening()
    const deadline = args[0]
      ? Date.now() + Number(args[0]) * 1000
      : Math.min(listenUntil ?? Date.now() + 300_000, Date.now() + MAX_WAIT_MS)
    while (Date.now() < deadline) {
      exitOnCreditStop()
      const [id] = listPending()
      if (id) {
        const until = extendListening()
        if (until) console.log(`(listen session: refilled, ${remaining(until)} left)`)
        printRequest(id)
        process.exit(0)
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    if (listenUntil && !readListening()) {
      stopListening()
      console.log('LISTEN_ENDED: listen session is over.')
      process.exit(3)
    }
    console.log('TIMEOUT: no request arrived yet.')
    process.exit(2)
  }
  case 'show': {
    const [id, ...flags] = args
    showReminders = flags.includes('--reminders')
    printRequest(id, {
      history: flags.includes('--history'),
      tools: flags.includes('--tools'),
      system: flags.includes('--system'),
    })
    break
  }
  case 'reply': {
    const [id, source] = args
    if (!readPending(id)) {
      console.error(`No open request ${id}`)
      process.exit(1)
    }
    const blocks = normalizeReply(readReplyInput(source))
    writeReply(id, blocks)
    console.log(`Replied to ${id} with ${blocks.length} block(s).`)
    break
  }
  default:
    console.log('usage: bridge-cli.mjs listen [minutes] | stop | wait [seconds] | list | show <id> [--history] [--tools] [--system] | reply <id> <file|->')
    process.exit(1)
}
