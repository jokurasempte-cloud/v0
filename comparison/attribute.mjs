#!/usr/bin/env node
// Attributes each recorded request to the scan command that was typed before it (drive.mjs
// --scan 1 writes <terminal.log>.markers.jsonl) and shows how our router would classify it.
//   node comparison/attribute.mjs <recordings dir> <markers.jsonl>
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { responseBlocks } from './peek.mjs'
import { backgroundKind } from '../server/router.mjs'

const [dir, markersFile] = process.argv.slice(2)
const markers = readFileSync(markersFile, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line))
const short = (value, max = 140) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

function textOf(content) {
  if (typeof content === 'string') return content
  return (content || [])
    .map((block) => (block.type === 'text' ? block.text : block.type === 'tool_result' ? `[tool_result] ${textOf(block.content)}` : `[${block.type}]`))
    .join(' ')
}

function querySourceHint(body) {
  const header = (Array.isArray(body.system) ? body.system.map((block) => block.text).join('\n') : String(body.system || ''))
  return header.match(/cc_entrypoint=[^;\s]*/)?.[0] ?? ''
}

let current = '(initial prompt)'
for (const file of readdirSync(dir).filter((name) => name.endsWith('.json')).sort()) {
  const record = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
  while (markers.length && markers[0].at <= (record.startedAt ?? 0)) current = markers.shift().line
  const body = typeof record.request.body === 'object' && record.request.body ? record.request.body : {}
  console.log(`\n#${record.seq} [${current}] ${record.request.method} ${record.request.path} -> ${record.response.status} ${record.durationMs}ms`)
  if (!body.messages) continue
  const tools = (body.tools || []).map((tool) => tool.name || tool.type)
  const lastUser = body.messages.findLast((message) => message.role === 'user')
  const kind = record.request.path.includes('count_tokens') ? 'count_tokens (estimated locally)' : (backgroundKind(body) ?? 'v0')
  console.log(
    `  model=${body.model} max=${body.max_tokens} msgs=${body.messages.length} tools=${tools.length > 5 ? tools.length : `[${tools.join(',')}]`} fmt=${body.output_config?.format?.type || '-'} tool_choice=${JSON.stringify(body.tool_choice ?? null)} ${querySourceHint(body)}`,
  )
  console.log(`  router: ${kind}`)
  console.log(`  last user: ${short(textOf(lastUser?.content), 260)}`)
  const reply = responseBlocks(record)
    .map((block) => (block.type === 'text' ? block._text || block.text : block.type === 'tool_use' ? `[tool_use ${block.name} ${short(block._json, 80)}]` : block.type === 'thinking' ? '' : `[${block.type}]`))
    .filter(Boolean)
    .join(' ')
  console.log(`  reply: ${short(reply, 200)}`)
}
