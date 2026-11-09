#!/usr/bin/env node
// Human-readable dump of a recordings directory: request shape, last message and response blocks.
//   node comparison/peek.mjs <recordings dir> [seq]
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const short = (value, max = 160) => String(value ?? '').replace(/\s+/g, ' ').slice(0, max)

export function responseBlocks(record) {
  const blocks = []
  for (const event of record.response.sse || []) {
    if (event.event === 'content_block_start') blocks.push({ ...event.data.content_block, _json: '', _text: '' })
    if (event.event === 'content_block_delta') {
      const block = blocks[blocks.length - 1]
      const delta = event.data.delta
      if (delta.type === 'text_delta') block._text += delta.text
      if (delta.type === 'input_json_delta') block._json += delta.partial_json
      if (delta.type === 'thinking_delta') block._text += delta.thinking
    }
  }
  if (record.response.body?.content) blocks.push(...record.response.body.content)
  return blocks
}

const [dir, only] = process.argv.slice(2)
const files = import.meta.url === `file://${process.argv[1]}` ? readdirSync(dir).filter((file) => file.endsWith('.json')).sort() : []

for (const file of files) {
  const record = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
  if (only && Number(only) !== record.seq) continue
  const body = typeof record.request.body === 'object' ? record.request.body : {}
  console.log(
    `\n#${record.seq} +${(record.offsetMs / 1000).toFixed(1)}s ${record.request.method} ${record.request.path} -> ${record.response.status} ${record.durationMs}ms`,
  )
  if (!body.messages) {
    if (record.response.body) console.log('  body:', short(JSON.stringify(record.response.body), 300))
    continue
  }
  const tools = (body.tools || []).map((tool) => tool.name || tool.type)
  const system = typeof body.system === 'string' ? body.system : (body.system || []).map((block) => block.text).join(' | ')
  console.log(
    `  model=${body.model} max=${body.max_tokens} msgs=${body.messages.length} tools=[${tools.length > 6 ? `${tools.length} tools` : tools.join(',')}] tool_choice=${JSON.stringify(body.tool_choice)} thinking=${JSON.stringify(body.thinking)} fmt=${body.output_config?.format?.type || '-'} effort=${body.output_config?.effort}`,
  )
  console.log(`  system: ${short(system.replace(/^x-anthropic-billing-header[^|]*\|/, ''), 200)}`)
  const last = body.messages.at(-1)
  const parts = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content
  for (const part of parts) {
    if (part.type === 'text') {
      console.log(`  ${last.role}.text: ${short(part.text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '[R]'), 220)}`)
    } else if (part.type === 'tool_result') {
      const content =
        typeof part.content === 'string'
          ? part.content
          : (part.content || []).map((item) => (item.type === 'text' ? item.text : JSON.stringify(item))).join(' ')
      console.log(`  ${last.role}.tool_result${part.is_error ? '(ERR)' : ''}: ${short(content, 260)}`)
    } else {
      console.log(`  ${last.role}.${part.type}: ${short(JSON.stringify(part), 200)}`)
    }
  }
  for (const block of responseBlocks(record)) {
    if (block.type === 'text') console.log(`  -> text: ${short(block._text || block.text, 300)}`)
    else if (block.type === 'tool_use' || block.type === 'server_tool_use')
      console.log(`  -> ${block.type} ${block.name}: ${short(block._json || JSON.stringify(block.input), 300)}`)
    else console.log(`  -> ${block.type}: ${short(JSON.stringify(block), 300)}`)
  }
  const stop =
    (record.response.sse || []).findLast((event) => event.event === 'message_delta')?.data?.delta?.stop_reason ??
    record.response.body?.stop_reason
  if (record.response.status !== 200) console.log('  error:', short(JSON.stringify(record.response.body), 300))
  console.log(`  stop=${stop}`)
}
