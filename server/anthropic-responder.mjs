import { randomBytes } from 'node:crypto'

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

// Same shape as Anthropic ids (msg_01…, toolu_01…, req_01… followed by 22 base62 chars).
export function anthropicId(prefix) {
  const bytes = randomBytes(22)
  let id = '01'
  for (const byte of bytes) id += BASE62[byte % 62]
  return `${prefix}_${id}`
}

function messageId() {
  return anthropicId('msg')
}

function cacheCreation(tokens) {
  return { ephemeral_5m_input_tokens: tokens, ephemeral_1h_input_tokens: 0 }
}

function startUsage({ inputTokens = 0, cacheCreationTokens = 0, cacheReadTokens = 0 }) {
  return {
    input_tokens: inputTokens,
    cache_creation_input_tokens: cacheCreationTokens,
    cache_read_input_tokens: cacheReadTokens,
    cache_creation: cacheCreation(cacheCreationTokens),
    output_tokens: 1,
    service_tier: 'standard',
    inference_geo: 'global',
    speed: 'standard',
  }
}

// The API only adds the top-level message_delta `cache_creation` when the prompt used cache_control.
function finalUsage({ inputTokens = 0, cacheCreationTokens = 0, cacheReadTokens = 0, caching = false }, outputTokens) {
  return {
    input_tokens: inputTokens,
    cache_creation_input_tokens: cacheCreationTokens,
    cache_read_input_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    iterations: [
      {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        cache_read_input_tokens: cacheReadTokens,
        cache_creation_input_tokens: cacheCreationTokens,
        cache_creation: cacheCreation(cacheCreationTokens),
        type: 'message',
      },
    ],
    ...(caching ? { cache_creation: cacheCreation(cacheCreationTokens) } : {}),
  }
}

export function sendAnthropicError(res, status, message, type = 'invalid_request_error') {
  if (res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ type: 'error', error: { type, message } }))
}

/**
 * Writes Anthropic Messages API responses (SSE stream or single JSON body)
 * while mirroring every content block into `blocks` for the conversation log.
 */
export class AnthropicResponder {
  /** `usage` = { inputTokens, cacheCreationTokens, cacheReadTokens } reported for the prompt. */
  constructor(res, { stream, model, onChange, usage = {} }) {
    this.res = res
    this.stream = stream
    this.model = model
    this.onChange = onChange
    this.usage = usage
    this.id = messageId()
    this.requestId = anthropicId('req')
    this.blocks = []
    this.open = null
    this.started = false
    this.pinged = false
    this.toolIndexById = new Map()
  }

  newToolId() {
    return anthropicId('toolu')
  }

  sse(event, data) {
    this.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  start() {
    if (this.started) return
    this.started = true
    if (!this.stream) return
    this.res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'request-id': this.requestId,
    })
    this.sse('message_start', {
      type: 'message_start',
      message: {
        id: this.id,
        type: 'message',
        role: 'assistant',
        model: this.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        stop_details: null,
        usage: startUsage(this.usage),
      },
    })
  }

  /**
   * Opens the SSE stream immediately and sends keep-alive pings until the returned stop function is
   * called. Claude Code retries a request (new id, same messages) when no response headers arrive
   * within its first-byte window, so a reply that v0 takes minutes to write must not hold them back.
   */
  holdOpen(intervalMs) {
    if (!this.stream) return () => {}
    this.start()
    const timer = setInterval(() => {
      if (this.writable()) this.sse('ping', { type: 'ping' })
    }, intervalMs)
    timer.unref?.()
    return () => clearInterval(timer)
  }

  writable() {
    return !this.res.writableEnded && !this.res.destroyed
  }

  /**
   * Like the API's redacted-thinking phase: a thinking block opens at once and carries empty
   * thinking_delta frames with `estimated_tokens` until the answer is ready, then a signature closes
   * it. Claude Code derives its "thinking / still thinking / thinking more / deep in thought" spinner
   * label and the final "thought for Ns" line from this phase; plain pings leave only the timer.
   */
  holdOpenThinking(intervalMs, tokensPerFrame = 50) {
    if (!this.stream) return () => {}
    const index = this.openBlock('thinking', { type: 'thinking', thinking: '', signature: '' }, { type: 'thinking', thinking: '', signature: '' })
    const frame = (estimated_tokens) => {
      this.sse('content_block_delta', {
        type: 'content_block_delta',
        index,
        delta: { type: 'thinking_delta', thinking: '', estimated_tokens },
      })
    }
    frame(tokensPerFrame)
    const timer = setInterval(() => {
      if (this.writable()) frame(tokensPerFrame)
    }, intervalMs)
    timer.unref?.()
    return () => {
      clearInterval(timer)
      if (!this.writable() || this.open?.key !== 'thinking') return
      frame(null)
      const signature = randomBytes(256).toString('base64')
      this.blocks[index].signature = signature
      this.sse('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature } })
      this.closeOpen()
    }
  }

  openBlock(key, block, logBlock) {
    this.start()
    this.closeOpen()
    const index = this.blocks.length
    this.blocks.push(logBlock)
    this.open = { key, index }
    if (this.stream) {
      this.sse('content_block_start', { type: 'content_block_start', index, content_block: block })
      // The API sends one ping right after the first content block opens.
      if (!this.pinged) {
        this.pinged = true
        this.sse('ping', { type: 'ping' })
      }
    }
    return index
  }

  closeOpen() {
    if (!this.open) return
    if (this.stream) {
      this.sse('content_block_stop', { type: 'content_block_stop', index: this.open.index })
    }
    this.open = null
  }

  text(key, delta) {
    if (!delta) return
    if (this.open?.key !== `text:${key}`) {
      this.openBlock(`text:${key}`, { type: 'text', text: '' }, { type: 'text', text: '' })
    }
    const index = this.open.index
    this.blocks[index].text += delta
    if (this.stream) {
      this.sse('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: delta } })
    }
    this.onChange?.(this.blocks)
  }

  toolStart(id, name, { server = false } = {}) {
    const index = this.openBlock(
      `tool:${id}`,
      server ? { type: 'server_tool_use', id, name, input: {} } : { type: 'tool_use', id, name, input: {}, caller: { type: 'direct' } },
      { type: server ? 'server_tool_use' : 'tool_use', id, name, inputJson: '' },
    )
    this.toolIndexById.set(id, index)
    this.onChange?.(this.blocks)
  }

  /** Server tool results (web_search_tool_result) arrive whole in content_block_start, like the API. */
  serverToolResult(block) {
    this.openBlock(`result:${block.tool_use_id}`, block, block)
    this.closeOpen()
    this.onChange?.(this.blocks)
  }

  toolDelta(id, partialJson, { allowEmpty = false } = {}) {
    const index = this.toolIndexById.get(id)
    if (index === undefined || (!partialJson && !allowEmpty)) return
    this.blocks[index].inputJson += partialJson
    if (this.stream && this.open?.index === index) {
      this.sse('content_block_delta', {
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: partialJson },
      })
    }
    this.onChange?.(this.blocks)
  }

  toolEnd(id) {
    if (this.open?.key === `tool:${id}`) this.closeOpen()
  }

  toolCall(id, name, input) {
    if (this.toolIndexById.has(id)) {
      const block = this.blocks[this.toolIndexById.get(id)]
      if (!block.inputJson) block.inputJson = JSON.stringify(input ?? {})
      return
    }
    this.toolStart(id, name)
    this.toolDelta(id, JSON.stringify(input ?? {}))
    this.toolEnd(id)
  }

  finish(stopReason, usage = {}) {
    this.start()
    this.closeOpen()
    const anthropicUsage = finalUsage(this.usage, usage.outputTokens ?? 0)
    if (usage.webSearchRequests) {
      anthropicUsage.server_tool_use = { web_search_requests: usage.webSearchRequests, web_fetch_requests: 0 }
    }
    if (this.stream) {
      this.sse('message_delta', {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null },
        usage: anthropicUsage,
      })
      this.sse('message_stop', { type: 'message_stop' })
      this.res.end()
      return
    }
    const content = this.blocks.map((block) => {
      if (block.type === 'text') return { type: 'text', text: block.text }
      if (block.type === 'web_search_tool_result' || block.type === 'thinking') return block
      let input = {}
      try {
        input = block.inputJson ? JSON.parse(block.inputJson) : {}
      } catch {}
      return { type: block.type, id: block.id, name: block.name, input }
    })
    this.res.writeHead(200, { 'content-type': 'application/json', 'request-id': this.requestId })
    this.res.end(
      JSON.stringify({
        id: this.id,
        type: 'message',
        role: 'assistant',
        model: this.model,
        content,
        stop_reason: stopReason,
        stop_sequence: null,
        stop_details: null,
        usage: { ...startUsage(this.usage), ...anthropicUsage },
      }),
    )
  }

  fail(status, message, type = 'api_error') {
    if (this.res.destroyed) return
    if (!this.started || !this.stream) {
      sendAnthropicError(this.res, status, message, type)
      return
    }
    this.closeOpen()
    this.sse('error', { type: 'error', error: { type, message } })
    this.res.end()
  }
}
