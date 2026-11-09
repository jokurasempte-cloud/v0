import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import { normalizeReply, takeReply } from './bridge.mjs'

const MAX_EXCHANGES = 300
const MAX_TEXT = 20_000

function clip(text, max = MAX_TEXT) {
  if (typeof text !== 'string') return ''
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} karakter kırpıldı)` : text
}

function summarizeBlocks(content) {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : content || []
  return blocks.map((block) => {
    switch (block.type) {
      case 'text':
        return { type: 'text', text: clip(block.text) }
      case 'tool_result': {
        const text =
          typeof block.content === 'string'
            ? block.content
            : (block.content || []).map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('\n')
        return { type: 'tool_result', toolUseId: block.tool_use_id, isError: !!block.is_error, text: clip(text, 4000) }
      }
      case 'tool_use':
        return { type: 'tool_use', id: block.id, name: block.name, inputJson: clip(JSON.stringify(block.input ?? {}, null, 2), 4000) }
      default:
        return { type: block.type }
    }
  })
}

class ExchangeLog extends EventEmitter {
  exchanges = []
  pendingReplies = new Map()
  flushTimers = new Map()

  create(body, { target }) {
    const messages = body.messages || []
    const last = messages.findLast((message) => message.role !== 'system')
    const exchange = {
      id: randomUUID(),
      startedAt: Date.now(),
      finishedAt: null,
      status: 'pending',
      requestedModel: body.model,
      target,
      stream: !!body.stream,
      messageCount: messages.length,
      toolCount: (body.tools || []).length,
      systemChars: JSON.stringify(body.system ?? '').length,
      input: last ? { role: last.role, blocks: summarizeBlocks(last.content) } : null,
      response: [],
      stopReason: null,
      usage: null,
      error: null,
      auto: false,
    }
    Object.defineProperty(exchange, 'raw', { value: body, enumerable: false })
    this.exchanges.push(exchange)
    if (this.exchanges.length > MAX_EXCHANGES) this.exchanges.shift()
    this.emit('update', exchange)
    return exchange
  }

  get(id) {
    return this.exchanges.find((exchange) => exchange.id === id)
  }

  update(exchange, patch, { immediate = false } = {}) {
    Object.assign(exchange, patch)
    if (immediate) {
      clearTimeout(this.flushTimers.get(exchange.id))
      this.flushTimers.delete(exchange.id)
      this.emit('update', exchange)
      return
    }
    if (this.flushTimers.has(exchange.id)) return
    this.flushTimers.set(
      exchange.id,
      setTimeout(() => {
        this.flushTimers.delete(exchange.id)
        this.emit('update', exchange)
      }, 120),
    )
  }

  /** Resolves with output blocks from either the v0 bridge mailbox or the UI reply form. */
  waitForReply(exchange, signal) {
    return new Promise((resolve, reject) => {
      const settle = (fn, value) => {
        clearInterval(poll)
        this.pendingReplies.delete(exchange.id)
        fn(value)
      }
      const poll = setInterval(() => {
        try {
          const content = takeReply(exchange.id)
          if (content) settle(resolve, normalizeReply(content))
        } catch (error) {
          settle(reject, error)
        }
      }, 200)
      this.pendingReplies.set(exchange.id, (blocks) => settle(resolve, blocks))
      signal.addEventListener('abort', () => settle(reject, new Error('Claude Code isteği iptal etti')))
    })
  }

  submitReply(id, text) {
    const resolve = this.pendingReplies.get(id)
    if (!resolve) return false
    resolve(normalizeReply(text))
    return true
  }

  clear() {
    this.exchanges = this.exchanges.filter((exchange) => this.pendingReplies.has(exchange.id))
    this.emit('reset')
  }
}

export const exchangeLog = new ExchangeLog()
