#!/usr/bin/env node
// Prints a compact per-request summary of a recordings directory.
//   node comparison/summarize.mjs comparison/recordings/reference [--json]
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export function loadRecordings(dir) {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({ file: name, ...JSON.parse(readFileSync(path.join(dir, name), 'utf8')) }))
}

function systemText(system) {
  if (!system) return ''
  return typeof system === 'string' ? system : system.map((block) => block.text || '').join('\n')
}

function lastUserText(messages = []) {
  const last = messages.findLast((message) => message.role === 'user')
  if (!last) return ''
  if (typeof last.content === 'string') return last.content
  return last.content.map((block) => block.text || (block.type === 'tool_result' ? `[tool_result]` : `[${block.type}]`)).join(' ')
}

export function classify(body) {
  const system = systemText(body.system)
  const user = lastUserText(body.messages)
  if ((body.max_tokens ?? 0) <= 1) return 'quota-check'
  if (/session title|title for|generate a (concise|short).*title/i.test(system + user)) return 'title'
  if (/suggest|predict what the user/i.test(system) && !body.tools?.length) return 'prompt-suggestion'
  if (/summar/i.test(system) && !body.tools?.length) return 'summary'
  if (body.tools?.length) return 'agent'
  return 'helper'
}

export function summarize(record) {
  const { request, response } = record
  const body = typeof request.body === 'object' ? request.body : {}
  const events = response.sse || []
  const eventCounts = {}
  for (const { event } of events) eventCounts[event] = (eventCounts[event] || 0) + 1
  const start = events.find((e) => e.event === 'message_start')?.data?.message
  const delta = events.findLast((e) => e.event === 'message_delta')?.data
  const blocks = events.filter((e) => e.event === 'content_block_start').map((e) => e.data.content_block.type)
  const text = events
    .filter((e) => e.event === 'content_block_delta' && e.data.delta?.type === 'text_delta')
    .map((e) => e.data.delta.text)
    .join('')
  const json = typeof response.body === 'object' ? response.body : null
  return {
    seq: record.seq,
    offsetMs: record.offsetMs,
    durationMs: record.durationMs,
    method: request.method,
    path: request.path,
    kind: request.path.startsWith('/v1/messages') && body.messages ? classify(body) : '-',
    model: body.model,
    maxTokens: body.max_tokens,
    stream: body.stream,
    thinking: body.thinking,
    effort: body.output_config?.effort ?? body.effort,
    contextManagement: body.context_management,
    metadataKeys: body.metadata ? Object.keys(body.metadata) : undefined,
    topLevelKeys: Object.keys(body).sort(),
    messages: body.messages?.length,
    tools: body.tools?.map((tool) => tool.name),
    systemBlocks: Array.isArray(body.system) ? body.system.map((block) => (block.text || '').length) : body.system ? [String(body.system).length] : [],
    systemCache: Array.isArray(body.system) ? body.system.map((block) => block.cache_control?.type || '-') : [],
    lastUser: lastUserText(body.messages).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '[reminder]').slice(0, 160),
    beta: request.headers['anthropic-beta'],
    userAgent: request.headers['user-agent'],
    xApp: request.headers['x-app'],
    status: response.status,
    eventCounts,
    blocks: json?.content ? json.content.map((block) => block.type) : blocks,
    stopReason: delta?.delta?.stop_reason ?? json?.stop_reason,
    usageStart: start?.usage,
    usageEnd: delta?.usage ?? json?.usage,
    text: (text || json?.content?.find?.((block) => block.type === 'text')?.text || '').slice(0, 200),
    bodySize: JSON.stringify(request.body ?? '').length,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2]
  const rows = loadRecordings(dir).map(summarize)
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(rows, null, 2))
  } else {
    for (const row of rows) {
      console.log(
        `#${row.seq} +${row.offsetMs}ms ${row.method} ${row.path} [${row.kind}] ${row.status} ${row.durationMs}ms model=${row.model} max=${row.maxTokens} msgs=${row.messages} tools=${row.tools?.length ?? 0} size=${row.bodySize}`,
      )
      if (row.messages) {
        console.log(`   thinking=${JSON.stringify(row.thinking)} effort=${row.effort} keys=${row.topLevelKeys.join(',')}`)
        console.log(`   system=${JSON.stringify(row.systemBlocks)} cache=${JSON.stringify(row.systemCache)} beta=${row.beta}`)
        console.log(`   user: ${row.lastUser}`)
        console.log(`   -> blocks=${JSON.stringify(row.blocks)} stop=${row.stopReason} events=${JSON.stringify(row.eventCounts)}`)
        console.log(`   usage start=${JSON.stringify(row.usageStart)} end=${JSON.stringify(row.usageEnd)}`)
        if (row.text) console.log(`   text: ${row.text.replace(/\n/g, ' ')}`)
      }
    }
  }
}
