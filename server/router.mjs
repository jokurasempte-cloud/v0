import path from 'node:path'
import { AnthropicResponder, anthropicId, sendAnthropicError } from './anthropic-responder.mjs'
import { removePending, writePending } from './bridge.mjs'
import { exchangeLog } from './exchange-log.mjs'

// Claude Code's background calls must not land in the v0 mailbox:
//  - quota / model checks send max_tokens 1
//  - structured helpers (session title, …) send output_config.format = json_schema without tools
//  - legacy helpers (summaries, suggestions) go to the small fast model (haiku) without tools
//  - subagent progress labels (agent_summary) fork the subagent conversation with its tools
//    and append "Describe your most recent action in 3-5 words…"; they fire on a timer while a
//    subagent runs and would otherwise interleave with real requests in the mailbox
// The main agent loop always sends tools, and /compact keeps going to v0 because it uses
// the main model without a json_schema format.
const AGENT_SUMMARY_PROMPT = /^Describe (?:your|the agent's) most recent action in 3-5 words/m
// WebFetch's apply step sends the fetched page to the main model without tools. When the main
// model is haiku it would look like a legacy helper, but its answer becomes the tool result.
const WEB_FETCH_APPLY = /^\s*Web page content:\n---\n/
// /insights sends ~9 tool-less side queries whose JSON answers build the report; an empty
// helper reply would leave every section blank, so they go to v0 whatever the model is.
const INSIGHTS_PROMPT =
  /Analyze this Claude Code (?:session|usage data)|Summarize this portion of a Claude Code session transcript|"At a Glance" summary for a Claude Code usage insights report/
// prompt_suggestion forks the main conversation (with its tools) after every turn to predict
// the user's next input for the ghost-text hint. It is cosmetic and would otherwise put an
// extra request in the mailbox after each turn; an empty reply simply shows no suggestion.
const PROMPT_SUGGESTION = /^\[SUGGESTION MODE: /

// /goal and type:"prompt" hooks ask a tool-less evaluator for {ok, reason[, impossible]} as
// json_schema. The verdict decides whether Claude stops or keeps working, so a canned
// {"ok":false} would loop the goal forever; it goes to v0 like a real question.
function isHookEvaluator(body) {
  const schema = body.output_config?.format?.schema
  return schema?.properties?.ok?.type === 'boolean' && !!schema.properties.reason
}
// Background sessions (/fork, /background) get tool-less side queries on the small-model
// getter: agent_namer labels the job and agent_classifier turns the latest assistant tail into
// a {state, detail, tempo, ...} status for notifications and the session list. Both are
// cosmetic; with an Opus main model they would land in the mailbox after every background turn.
const JOB_NAMER_PROMPT = /^2-4 word lowercase label for this job\./
const JOB_CLASSIFIER_INPUT = /^Current state: \w+ \(for \d+m\)\nTool calls so far:/
// Auto-memory background forks (extract_memories after a run of turns, auto_dream as a periodic
// consolidation pass) carry the main tools and would land in the mailbox after normal turns.
// Both are GrowthBook-gated and stayed off in stock gateway runs; the main agent saves memories
// itself when asked. An empty reply is their "nothing to save" outcome.
const MEMORY_EXTRACTION_PROMPT = /^You are now acting as the memory extraction subagent\./m
const MEMORY_DREAM_PROMPT = /^You are performing a dream \u2014 a reflective pass over your memory files\./m
// tool_use_summary_generation asks a tool-less helper for a past-tense label of a finished tool
// batch ("Read config.json"); the small-model getter can be the main model.
const TOOL_SUMMARY_INPUT = /Tools completed:\n\nTool: [\s\S]*\n\nLabel:\s*$/
// MCP elicitation forms parse natural-language dates ("next Monday") with a tool-less helper; an
// empty reply would reject the user's input, so it goes to v0 even on the small model.
const MCP_DATETIME_PARSE = /Parse the user's input into ISO 8601 format\. Return ONLY the formatted string/

export function backgroundKind(body) {
  if ((body.max_tokens ?? 0) <= 1) return 'quota-check'
  const lastText = lastUserText(body.messages)
  if (AGENT_SUMMARY_PROMPT.test(lastText)) return 'agent-summary'
  if (PROMPT_SUGGESTION.test(lastText)) return 'prompt-suggestion'
  if (MEMORY_EXTRACTION_PROMPT.test(lastText)) return 'memory-extract'
  if (MEMORY_DREAM_PROMPT.test(lastText)) return 'memory-dream'
  const noTools = !body.tools?.length
  if (noTools && isHookEvaluator(body)) return null
  if (noTools && JOB_NAMER_PROMPT.test(lastText)) return 'job-name'
  if (noTools && JOB_CLASSIFIER_INPUT.test(lastText)) return 'job-state'
  if (noTools && TOOL_SUMMARY_INPUT.test(lastText)) return 'tool-summary'
  if (noTools && body.output_config?.format?.type === 'json_schema') return 'structured'
  const needsV0 = WEB_FETCH_APPLY.test(lastText) || INSIGHTS_PROMPT.test(lastText) || MCP_DATETIME_PARSE.test(lastText)
  if (noTools && /haiku/.test(body.model || '') && !needsV0) return 'helper'
  return null
}

// Token counts are estimated (~3 JSON chars per token, measured against real API usage).
export function estimateTokens(body) {
  return Math.max(1, Math.ceil(JSON.stringify(body ?? {}).length / 3))
}

function requestTokens(body) {
  return estimateTokens({ system: body.system, messages: body.messages, tools: body.tools })
}

// Mirrors prompt-caching accounting: when the request carries cache_control breakpoints, the
// prefix already sent in this session counts as a cache read and the rest as cache creation
// (the API then reports only a couple of uncached input tokens).
const cachedPrefixBySession = new Map()

function promptUsage(body) {
  const total = requestTokens(body)
  if (!JSON.stringify(body.system ?? '').includes('cache_control') && !JSON.stringify(body.messages ?? '').includes('cache_control')) {
    return { inputTokens: total, cacheCreationTokens: 0, cacheReadTokens: 0, caching: false }
  }
  let sessionId = 'default'
  try {
    sessionId = JSON.parse(body.metadata?.user_id || '{}').session_id || sessionId
  } catch {}
  const cacheKey = `${sessionId}:${body.model}`
  const cached = Math.min(cachedPrefixBySession.get(cacheKey) ?? 0, total)
  cachedPrefixBySession.set(cacheKey, total)
  if (cachedPrefixBySession.size > 200) cachedPrefixBySession.delete(cachedPrefixBySession.keys().next().value)
  const uncached = Math.min(2, total)
  return { inputTokens: uncached, cacheCreationTokens: Math.max(0, total - cached - uncached), cacheReadTokens: cached, caching: true }
}

// Output tokens measured against real API usage: ~2.2 chars per token, plus ~52 tokens of
// framing per tool_use block (estimate vs. API: text 70/73, text+Write 108/114, Bash 97/89).
const OUTPUT_CHARS_PER_TOKEN = 2.2
const TOOL_USE_OVERHEAD_TOKENS = 52

function outputTokens(chars, toolCalls) {
  return Math.max(1, Math.ceil(chars / OUTPUT_CHARS_PER_TOKEN) + toolCalls * TOOL_USE_OVERHEAD_TOKENS)
}

function textOf(content) {
  if (typeof content === 'string') return content
  return (content || []).map((block) => (block.type === 'text' ? block.text : '')).join('\n')
}

function lastUserText(messages) {
  const last = (messages || []).findLast((message) => message.role === 'user')
  return textOf(last?.content)
}

const STOP_WORDS = new Set(
  'a an the and or to of in on for with from by at into that this then please can could you would me my i we our it its is are be run make create add fix write build implement update check help look named called file new tell show give no other files touched working directory content contents step steps order use using finally'.split(
    ' ',
  ),
)

/** Text of the first user message, unwrapped from the <session>/<conversation> data tags helpers use. */
function helperSubject(body) {
  const firstUser = (body.messages || []).find((message) => message.role === 'user')
  const raw = textOf(firstUser?.content)
  return (raw.match(/<(session|conversation)>([\s\S]*?)<\/\1>/)?.[2] ?? raw)
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
    .trim()
}

const IDENTIFIER = /[\w-]+\.[a-z][\w]{0,7}\b|#\d+/gi
const NOT_FILE_EXTENSIONS = new Set(['com', 'org', 'net', 'io', 'dev', 'ai', 'app', 'js'])
const DETAIL_FILLER = new Set(['that', 'which', 'where', 'when', 'because', 'containing', 'contains', 'text', 'word', 'line', 'single', 'exactly', 'just', 'only', 'nothing', 'else'])
const LEADING_FILLER = /^(?:#+\s*plan:\s*|(?:first|please|now|then|next),?\s+|use (?:the )?\w+(?: tool)? to\s+)+/i
const NAME_VERBS = new Set(
  'add build check clean create debug delete deploy edit fetch find fix generate implement install migrate move read refactor remove rename review run search set test update upgrade write'.split(' '),
)

function sentenceCase(text) {
  return /^[a-z]/.test(text) && !/^[a-z][\w-]*\.[a-z]/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** Dotted identifiers (file names, domains, Node.js) and #123 refs, deduplicated in order. */
function identifiersIn(text) {
  const seen = new Set()
  return [...text.matchAll(IDENTIFIER)]
    .map((match) => match[0])
    .filter((id) => !/^(?:e\.g|i\.e|etc)\b/i.test(id) && !seen.has(id.toLowerCase()) && seen.add(id.toLowerCase()))
}

/** Up to two content words from the clause right after an identifier: "notes.txt containing the text scan test" -> "scan test". */
function detailAfter(text, identifier) {
  const at = text.indexOf(identifier)
  if (at === -1) return []
  const clause = text
    .slice(at + identifier.length)
    .replace(/(["'`“‘])[^"'`”’]*\1|[“‘][^”’]*[”’]/g, ' ')
    .split(/[,.;:!?()\n]|\b(?:then|and|so)\b/)[0]
  return clause
    .split(/\s+/)
    .filter((word) => /^[\w-]+$/.test(word) && !STOP_WORDS.has(word.toLowerCase()) && !DETAIL_FILLER.has(word.toLowerCase()))
    .slice(0, 2)
}

/** Short noun-phrase title (2-5 words) in the spirit of Claude Code's title prompt, without a model call. */
export function heuristicTitle(body) {
  const session = helperSubject(body)
  const ids = identifiersIn(session).slice(0, 3)
  if (ids.length >= 2) return sentenceCase(`${ids.slice(0, -1).join(', ')} and ${ids.at(-1)}`)
  if (ids.length === 1) {
    const detail = detailAfter(session, ids[0])
    const extension = ids[0].split('.').at(-1).toLowerCase()
    const tail = detail.length ? detail : [ids[0].startsWith('#') ? 'issue' : NOT_FILE_EXTENSIONS.has(extension) ? 'page' : 'file']
    return sentenceCase([ids[0], ...tail].join(' '))
  }
  const words = session
    .replace(/[`'"“”‘’(){}[\]<>,.;:!?#*]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !STOP_WORDS.has(word.toLowerCase()))
    .slice(0, 5)
  if (words.length === 0) return 'New session'
  return sentenceCase((words.length === 1 ? [...words, 'session'] : words).join(' '))
}

/**
 * Kebab-case session name (2-4 words) for the rename helper, e.g. after a plan is approved.
 * "Create a file named notes.txt ..." -> "create-notes-txt-file"
 */
export function heuristicName(body) {
  const subject = helperSubject(body)
  const lead = subject.replace(LEADING_FILLER, '').trim()
  const verb = lead.match(/^[a-z]+/i)?.[0]?.toLowerCase()
  const identifier = identifiersIn(subject)[0]
  if (identifier && verb && NAME_VERBS.has(verb)) {
    if (identifier.startsWith('#')) return `${verb}-issue-${identifier.slice(1)}`
    const parts = identifier.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).slice(0, 2)
    const isFile = !NOT_FILE_EXTENSIONS.has(parts.at(-1))
    return [verb, ...parts, ...(isFile ? ['file'] : [])].slice(0, 4).join('-')
  }
  const words = [
    ...new Set(
      subject
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word && !/^\d+$/.test(word) && !STOP_WORDS.has(word)),
    ),
  ].slice(0, 3)
  return words.length >= 2 ? words.join('-') : [...words, 'session'].join('-')
}

const ACTION_VERBS = {
  Bash: 'Running',
  Read: 'Reading',
  Edit: 'Editing',
  Write: 'Writing',
  NotebookEdit: 'Editing',
  Grep: 'Searching',
  Glob: 'Finding files',
  WebFetch: 'Fetching',
  WebSearch: 'Searching web for',
  Agent: 'Delegating',
  ToolSearch: 'Loading tools',
  Skill: 'Running',
  Monitor: 'Monitoring',
  TaskStop: 'Stopping task',
  SendMessage: 'Messaging agent',
  AskUserQuestion: 'Asking the user',
  EnterWorktree: 'Entering worktree',
  ExitWorktree: 'Leaving worktree',
  EnterPlanMode: 'Planning',
  ExitPlanMode: 'Presenting plan',
  CronCreate: 'Scheduling',
  CronDelete: 'Removing schedule',
  CronList: 'Listing schedules',
}

function actionTarget(input = {}) {
  if (input.skill) return `${input.skill} skill`
  const file = input.file_path || input.notebook_path || input.path
  if (file) return path.basename(String(file))
  if (input.command) return String(input.command).trim().split(/\s+/)[0]
  return String(input.pattern || input.query || input.url || '')
}

/** "List files in demo" -> "Listing files in demo" */
function gerundPhrase(description) {
  const [first = '', ...rest] = description.trim().split(/\s+/)
  const lower = first.toLowerCase()
  let verb
  if (lower.endsWith('ing')) verb = lower
  else if (/[^aeiou]e$/.test(lower)) verb = `${lower.slice(0, -1)}ing`
  else if (/^[^aeiou]*[aeiou][bdgmnpt]$/.test(lower)) verb = `${lower}${lower.at(-1)}ing`
  else verb = `${lower}ing`
  return [verb.charAt(0).toUpperCase() + verb.slice(1), ...rest].join(' ')
}

const WORKFLOW_TASK_MARKER = 'The computed task text follows:'

/**
 * Label from the subagent's task prompt, for summary forks taken before its first tool call.
 * "Use the Bash tool to run `sleep 20`. ..." -> "Running sleep 20"
 */
function taskLabel(messages = []) {
  const firstUser = messages.find((message) => message.role === 'user')
  if (!firstUser) return null
  const blocks = typeof firstUser.content === 'string' ? [{ type: 'text', text: firstUser.content }] : firstUser.content
  let task = blocks
    .filter((block) => block.type === 'text' && !block.text.trimStart().startsWith('<system-reminder>'))
    .map((block) => block.text)
    .join('\n')
  const workflowAt = task.indexOf(WORKFLOW_TASK_MARKER)
  if (workflowAt !== -1) task = task.slice(workflowAt + WORKFLOW_TASK_MARKER.length)
  const sentence = task.trim().split(/(?<=[.!?])\s|\n/)[0]?.trim()
  if (!sentence) return null
  const command = sentence.match(/`([^`]+)`/)?.[1]
  if (command) return `Running ${command.trim().split(/\s+/).slice(0, 3).join(' ')}`
  const action = sentence
    .replace(/^use (?:the )?\w+ tool to\s+/i, '')
    .replace(/\S*\/([^/\s]+)/g, '$1')
    .replace(/\s+(?:with|containing|and|then|so)\b.*$/i, '')
    .replace(/[`"',:;]|\.$/g, '')
    .split(/\s+/)
    .slice(0, 5)
  while (action.length > 2 && /^(in|on|to|of|for|the|a|an|at|from)$/i.test(action.at(-1))) action.pop()
  return action.length ? gerundPhrase(action.join(' ')) : null
}

/** 3-5 word "-ing" progress label for a running subagent, from its latest tool call. */
export function heuristicActionLabel(body) {
  const lastToolUse = (body.messages || [])
    .filter((message) => message.role === 'assistant' && Array.isArray(message.content))
    .flatMap((message) => message.content)
    .findLast((block) => block.type === 'tool_use')
  if (!lastToolUse) {
    const previous = lastUserText(body.messages).match(/^Previous: (.+?) \u2014/m)?.[1]
    return previous || taskLabel(body.messages) || 'Working on the task'
  }
  const description = lastToolUse.input?.description
  const label =
    typeof description === 'string' && description.trim()
      ? gerundPhrase(description)
      : `${ACTION_VERBS[lastToolUse.name] || `Using ${lastToolUse.name}`} ${actionTarget(lastToolUse.input)}`
  return label.replace(/\s+/g, ' ').trim().split(' ').slice(0, 5).join(' ')
}

const DONE_VERBS = {
  Bash: 'Ran',
  Read: 'Read',
  Edit: 'Edited',
  Write: 'Created',
  NotebookEdit: 'Edited',
  Grep: 'Searched for',
  Glob: 'Found',
  WebFetch: 'Fetched',
  WebSearch: 'Searched web for',
  Agent: 'Delegated',
  ToolSearch: 'Loaded tools',
  Skill: 'Ran',
}

/** Past-tense label for a finished tool batch: "Read config.json", "Ran pytest". */
export function heuristicToolSummary(body) {
  const match = lastUserText(body.messages).match(/^Tool: (\S+)\nInput: (.*)$/m)
  if (!match) return 'Completed tool calls'
  const [, name, rawInput] = match
  let input = {}
  try {
    input = JSON.parse(rawInput)
  } catch {
    for (const key of ['file_path', 'notebook_path', 'path', 'command', 'pattern', 'query', 'url']) {
      const value = rawInput.match(new RegExp(`"${key}":\\s*"((?:[^"\\\\]|\\\\.)*)`))?.[1]
      if (value) input[key] = value
    }
  }
  const target = input.command
    ? String(input.command).trim().split(/\s+/).slice(0, 2).join(' ')
    : actionTarget(input)
  const verb = DONE_VERBS[name] || `Used ${name}`
  return `${verb} ${target}`.replace(/\s+/g, ' ').trim().slice(0, 60)
}

function clipWords(text, max) {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, max + 1)
  return cut
    .slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(max * 0.6)))
    .replace(/(?:[\s,;:—-]+|\s+(?:at|in|on|to|of|for|the|a|an|from|with|and))+$/i, '')
}

/** "write the word forked into a file named fork.txt" -> "fork.txt forked word" */
export function heuristicJobName(body) {
  const ask = lastUserText(body.messages).match(/^User: "([\s\S]*?)"$/m)?.[1] ?? ''
  const identifier = ask.match(/[\w-]+\.[a-z][\w]{0,7}\b|#\d+/i)?.[0]?.toLowerCase()
  const words = ask
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word && word.length > 2 && !STOP_WORDS.has(word) && !identifier?.includes(word))
  const label = [...new Set([identifier, ...words].filter(Boolean))].slice(0, 3).join(' ')
  return label || 'background job'
}

const OFFER_CLOSING = /\b(let me know|if you(?:'d| would)? (?:like|want)|want me to|shall i also|happy to)\b/i
const FORWARD_INTENT = /^(?:now |next,? )?(?:let me|i'll|i will|running|checking|waiting)\b/i

/** Job status in the classifier's output format, from the tail of the agent's last message. */
export function heuristicJobState(body) {
  const input = lastUserText(body.messages)
  const tail = input.split(/Assistant message tail \(last \d+ chars\):\n/)[1]?.trim() ?? ''
  const closingParagraph = tail.split(/\n\s*\n/).at(-1)?.replace(/[`*_]/g, '').trim() ?? ''
  const sentences = closingParagraph.split(/(?<=[.!?])\s+/).filter(Boolean)
  const closing = sentences.at(-1) ?? ''
  const detail = clipWords(sentences[0] ?? 'no output yet', 64).replace(/\.$/, '')
  if (/\?$/.test(closing) && !OFFER_CLOSING.test(closing)) {
    return { state: 'blocked', detail, tempo: 'blocked', needs: clipWords(closing, 180), output: {} }
  }
  if (FORWARD_INTENT.test(closing) || !tail) return { state: 'working', detail, tempo: 'active', output: {} }
  return { state: 'done', detail, tempo: 'idle', output: { result: clipWords(sentences[0], 180) } }
}

function valueForSchema(schema, key, body) {
  switch (schema?.type) {
    case 'object': {
      const result = {}
      for (const [name, child] of Object.entries(schema.properties || {})) {
        if (schema.required && !schema.required.includes(name)) continue
        result[name] = valueForSchema(child, name, body)
      }
      return result
    }
    case 'array':
      return []
    case 'boolean':
      return false
    case 'number':
    case 'integer':
      return 0
    case 'string':
      if (key === 'title') return heuristicTitle(body)
      if (key === 'name') return heuristicName(body)
      return ''
    default:
      return schema?.enum?.[0] ?? null
  }
}

function backgroundReply(kind, body) {
  if (kind === 'structured') {
    return JSON.stringify(valueForSchema(body.output_config.format.schema, null, body))
  }
  if (kind === 'agent-summary') return heuristicActionLabel(body)
  if (kind === 'job-name') return heuristicJobName(body)
  if (kind === 'job-state') return JSON.stringify(heuristicJobState(body))
  if (kind === 'tool-summary') return heuristicToolSummary(body)
  return ''
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const KEEPALIVE_PING_MS = 10_000
const THINKING_FRAME_MS = 2_000

function thinkingEnabled(body) {
  const type = body.thinking?.type
  return type === 'adaptive' || type === 'enabled'
}

async function streamBlocks(responder, blocks) {
  let outputChars = 0
  for (const [index, block] of blocks.entries()) {
    if (block.type === 'text') {
      for (const chunk of block.text.match(/[\s\S]{1,32}/g) || []) {
        responder.text(`v0-${index}`, chunk)
        outputChars += chunk.length
        await sleep(8)
      }
    } else if (block.type === 'tool_use' || block.type === 'server_tool_use') {
      const server = block.type === 'server_tool_use'
      const json = JSON.stringify(block.input ?? {})
      const id = block.id || (server ? anthropicId('srvtoolu') : responder.newToolId())
      responder.toolStart(id, block.name, { server })
      // Like the API: client tools get an empty first delta, then the JSON in small pieces.
      if (!server) responder.toolDelta(id, '', { allowEmpty: true })
      for (const chunk of json.match(/[\s\S]{1,48}/g) || []) {
        responder.toolDelta(id, chunk)
        await sleep(4)
      }
      responder.toolEnd(id)
      outputChars += json.length
    } else if (block.type === 'web_search_tool_result') {
      responder.serverToolResult(block)
    }
  }
  const toolCalls = blocks.filter((block) => block.type === 'tool_use').length
  const webSearchRequests = blocks.filter((block) => block.type === 'server_tool_use' && block.name === 'web_search').length
  // Server tools run inside the API turn, so only client tool calls end it with tool_use.
  const stopReason = toolCalls > 0 ? 'tool_use' : 'end_turn'
  responder.finish(stopReason, { outputTokens: outputTokens(outputChars, toolCalls), webSearchRequests })
}

export async function handleMessages(req, res, body) {
  rememberModel(body.model)
  const exchange = exchangeLog.create(body, { target: 'v0' })
  const controller = new AbortController()
  res.on('close', () => {
    if (!res.writableFinished) controller.abort()
  })

  const responder = new AnthropicResponder(res, {
    stream: !!body.stream,
    model: body.model,
    usage: promptUsage(body),
    onChange: (blocks) => exchangeLog.update(exchange, { response: blocks }),
  })

  try {
    const kind = backgroundKind(body)
    if (kind) {
      exchangeLog.update(exchange, { auto: true })
      const text = backgroundReply(kind, body)
      await streamBlocks(responder, text ? [{ type: 'text', text }] : [])
    } else {
      writePending(exchange.id, { id: exchange.id, createdAt: exchange.startedAt, body })
      exchangeLog.update(exchange, { status: 'awaiting-reply' }, { immediate: true })
      const stopKeepAlive = thinkingEnabled(body)
        ? responder.holdOpenThinking(THINKING_FRAME_MS)
        : responder.holdOpen(KEEPALIVE_PING_MS)
      let blocks
      try {
        blocks = await exchangeLog.waitForReply(exchange, controller.signal)
      } finally {
        stopKeepAlive()
      }
      // Drop the mailbox entry before streaming so `bridge-cli wait` cannot pick it up twice.
      removePending(exchange.id)
      exchangeLog.update(exchange, { status: 'streaming' }, { immediate: true })
      await streamBlocks(responder, blocks)
    }
    exchangeLog.update(
      exchange,
      { status: 'done', finishedAt: Date.now(), response: responder.blocks },
      { immediate: true },
    )
  } catch (error) {
    const message = `[v0 bridge] ${error?.message || String(error)}`
    console.log('[router] request failed:', message)
    if (!res.writableEnded) responder.fail(400, message, 'invalid_request_error')
    exchangeLog.update(
      exchange,
      { status: 'error', error: message, finishedAt: Date.now(), response: responder.blocks },
      { immediate: true },
    )
  } finally {
    removePending(exchange.id)
  }
}

export function handleCountTokens(res, body) {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ input_tokens: requestTokens(body) }))
}

// GET /v1/models (gateway model discovery, /model) lists the models this router has answered
// for plus the --model passed to the session; every model id is served by v0 anyway.
const seenModels = new Map()
const configuredModel = (process.env.CLAUDE_ARGS || '').match(/--model[\s=]+(\S+)/)?.[1]
if (configuredModel) seenModels.set(configuredModel, new Date().toISOString())

export function rememberModel(model) {
  if (model && !seenModels.has(model)) seenModels.set(model, new Date().toISOString())
}

function modelInfo(id) {
  return { type: 'model', id, display_name: id, created_at: seenModels.get(id) ?? new Date(0).toISOString() }
}

export function handleModels(res, modelId) {
  res.setHeader('request-id', anthropicId('req'))
  if (modelId) {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(modelInfo(decodeURIComponent(modelId))))
    return
  }
  const data = [...seenModels.keys()].map(modelInfo)
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null }))
}

export { sendAnthropicError }
