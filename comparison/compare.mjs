#!/usr/bin/env node
// Builds a Markdown report comparing two recording directories request by request.
//   node comparison/compare.mjs comparison/recordings/reference comparison/recordings/ours > comparison/REPORT.md
import { backgroundKind } from '../server/router.mjs'
import { loadRecordings, summarize } from './summarize.mjs'

const [refDir, oursDir] = process.argv.slice(2)
const ref = loadRecordings(refDir)
const ours = loadRecordings(oursDir)

const IGNORED_HEADERS = new Set(['host', 'content-length', 'x-claude-code-session-id', 'x-api-key', 'authorization', 'accept-encoding', 'connection'])

// The stock side may run a cheaper model than ours (e.g. claude-haiku-5-5 vs claude-opus-5-5).
// Model ids/names and thinking blocks (only some models emit them) are masked so the diff shows
// what our router changes, not what the model choice changes.
const dropThinking = (key, value) =>
  Array.isArray(value) ? value.filter((item) => !['thinking', 'redacted_thinking'].includes(item?.type)) : value

function normalize(value) {
  return JSON.stringify(value, dropThinking, 1)
    .replace(/\/tmp\/cmp\/[\w-]+\/work/g, '<WORKDIR>')
    .replace(/-tmp-cmp-[\w-]+?-work/g, '<WORKDIR-SLUG>')
    .replace(/\/tmp\/cmp\/[\w-]+\/home\/\.claude(-router)?/g, '<CONFIG_DIR>')
    .replace(/claude-(opus|sonnet|haiku|fable)-[\d-]+/g, '<MODEL_ID>')
    .replace(/\b(Opus|Sonnet|Haiku|Fable) \d+(\.\d+)?\b/g, '<MODEL_NAME>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<UUID>')
    .replace(/[0-9a-f]{64}/g, '<DEVICE_ID>')
    .replace(/toolu_\w+/g, '<TOOL_ID>')
    .replace(/msg_\w+/g, '<MSG_ID>')
}

function lineDiff(a, b, limit = 12) {
  const left = normalize(a).split('\n')
  const right = normalize(b).split('\n')
  const out = []
  const max = Math.max(left.length, right.length)
  for (let i = 0; i < max && out.length < limit; i++) {
    if (left[i] === right[i]) continue
    const x = left[i] ?? ''
    const y = right[i] ?? ''
    let start = 0
    while (start < x.length && x[start] === y[start]) start++
    let endX = x.length
    let endY = y.length
    while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
      endX--
      endY--
    }
    out.push(`line ${i}: ref \`${x.slice(Math.max(0, start - 40), endX + 20).replace(/`/g, "'")}\` / ours \`${y.slice(Math.max(0, start - 40), endY + 20).replace(/`/g, "'")}\``)
  }
  if (left.length !== right.length) out.push(`line count: ref ${left.length} / ours ${right.length}`)
  return out
}

function deferredTools(body) {
  const text = JSON.stringify(body.messages ?? [])
  const match = text.match(/load tool schemas before calling them:\\n([\s\S]*?)\\n\\n/)
  return match ? match[1].split('\\n') : []
}

function shape(value) {
  if (Array.isArray(value)) return value.length ? [shape(value[0])] : []
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])]))
  }
  return typeof value
}

function eventShapes(record) {
  return (record.response.sse || []).map((event) => {
    const data = event.data || {}
    if (event.event === 'message_start') {
      const { usage, ...message } = data.message || {}
      return `message_start ${JSON.stringify(shape(message))} usage=${JSON.stringify(Object.keys(usage || {}).sort())}`
    }
    if (event.event === 'content_block_start') return `content_block_start ${JSON.stringify(Object.keys(data.content_block || {}).sort())}`
    if (event.event === 'content_block_delta') return `content_block_delta ${data.delta?.type}`
    if (event.event === 'message_delta') return `message_delta delta=${JSON.stringify(Object.keys(data.delta || {}).sort())} usage=${JSON.stringify(Object.keys(data.usage || {}).sort())}`
    return event.event
  })
}

function collapse(list) {
  const out = []
  for (const item of list) {
    const last = out.at(-1)
    if (last && last.item === item) last.count++
    else out.push({ item, count: 1 })
  }
  return out.map(({ item, count }) => (count > 1 ? `${item} ×${count}` : item))
}

const lines = []
const p = (text = '') => lines.push(text)

p('# Claude Code: stock install vs. our router (listen mode)')
p()
p(`Reference: \`${refDir}\` (${ref.length} requests) · Ours: \`${oursDir}\` (${ours.length} requests)`)
p()
p('## Request sequence')
p()
p('| # | Reference | Ours |')
p('|---|---|---|')
const refRows = ref.map(summarize)
const oursRows = ours.map(summarize)
for (let i = 0; i < Math.max(refRows.length, oursRows.length); i++) {
  const cell = (row, record) => (row ? `${row.method} ${row.path.split('?')[0]} [${row.kind} · ${lane(record)}] → ${row.status} ${row.stopReason ?? ''} ${row.blocks?.length ? JSON.stringify(row.blocks) : ''}` : '—')
  p(`| ${i + 1} | ${cell(refRows[i], ref[i])} | ${cell(oursRows[i], ours[i])} |`)
}
p()

// Lane = how the router treats the request (auto-answered kind or v0) plus main loop vs. subagent,
// so timing-driven extras such as agent_summary do not shift every later pair.
function lane(record) {
  const body = record.request.body
  if (!body || typeof body !== 'object' || !Array.isArray(body.messages)) return '-'
  const subagent = /cc_is_subagent=true/.test(JSON.stringify(body.system?.[0] ?? ''))
  return `${backgroundKind(body) ?? 'v0'}${subagent ? ':subagent' : ''}`
}
refRows.forEach((row, index) => (row.lane = lane(ref[index])))
oursRows.forEach((row, index) => (row.lane = lane(ours[index])))
const pairKey = (row) => `${row.method} ${row.path.split('?')[0]} ${row.kind} ${row.lane}`
const used = new Set()
const pairs = refRows.map((row, index) => {
  const match = oursRows.findIndex((candidate, j) => !used.has(j) && pairKey(candidate) === pairKey(row))
  if (match !== -1) used.add(match)
  return { ref: ref[index], ours: match === -1 ? null : ours[match], row }
})

p('## Per-request comparison')
for (const { ref: a, ours: b, row } of pairs) {
  p()
  p(`### Ref #${a.seq} ${row.method} ${row.path.split('?')[0]} [${row.kind}] ↔ ${b ? `ours #${b.seq}` : '**missing in ours**'}`)
  if (!b) continue
  const headerDiffs = []
  for (const key of new Set([...Object.keys(a.request.headers), ...Object.keys(b.request.headers)])) {
    if (IGNORED_HEADERS.has(key)) continue
    const x = a.request.headers[key]
    const y = b.request.headers[key]
    if (x === y) continue
    if (key === 'anthropic-beta' && x && y) {
      const xs = x.split(',')
      const ys = y.split(',')
      const onlyRef = xs.filter((beta) => !ys.includes(beta))
      const onlyOurs = ys.filter((beta) => !xs.includes(beta))
      headerDiffs.push(
        onlyRef.length || onlyOurs.length
          ? `\`${key}\`: only ref [${onlyRef.join(', ')}] / only ours [${onlyOurs.join(', ')}]`
          : `\`${key}\`: same set, different order`,
      )
      continue
    }
    headerDiffs.push(`\`${key}\`: ref \`${x}\` / ours \`${y}\``)
  }
  p(`- Request headers: ${headerDiffs.length ? headerDiffs.join('; ') : 'identical (ignoring host, length, session id, credentials)'}`)
  const aBody = typeof a.request.body === 'object' ? a.request.body : {}
  const bBody = typeof b.request.body === 'object' ? b.request.body : {}
  const bodyDiff = lineDiff(aBody, bBody)
  p(`- Request body (normalized): ${bodyDiff.length ? '' : 'identical'}`)
  for (const line of bodyDiff) p(`  - ${line}`)
  if (aBody.tools) {
    const names = (body) => (body.tools || []).map((tool) => tool.name)
    const onlyRef = names(aBody).filter((name) => !names(bBody).includes(name))
    const onlyOurs = names(bBody).filter((name) => !names(aBody).includes(name))
    p(`- Tools: ${onlyRef.length || onlyOurs.length ? `only ref ${JSON.stringify(onlyRef)}, only ours ${JSON.stringify(onlyOurs)}` : `same ${names(aBody).length}`}`)
    const dRef = deferredTools(aBody)
    const dOurs = deferredTools(bBody)
    const dOnlyRef = dRef.filter((name) => !dOurs.includes(name))
    const dOnlyOurs = dOurs.filter((name) => !dRef.includes(name))
    if (dRef.length || dOurs.length) {
      p(`- Deferred tools: ${dOnlyRef.length || dOnlyOurs.length ? `only ref ${JSON.stringify(dOnlyRef)}, only ours ${JSON.stringify(dOnlyOurs)}` : `same ${dRef.length}`}`)
    }
  }
  p(`- Response status: ref ${a.response.status} / ours ${b.response.status}`)
  if (a.response.sse || b.response.sse) {
    const sa = collapse(eventShapes(a))
    const sb = collapse(eventShapes(b))
    const same = JSON.stringify(sa) === JSON.stringify(sb)
    p(`- SSE event structure: ${same ? 'identical' : 'differs'}`)
    if (!same) {
      p('  - ref: ' + sa.map((item) => `\`${item}\``).join(' → '))
      p('  - ours: ' + sb.map((item) => `\`${item}\``).join(' → '))
    }
  }
  const sumA = summarize(a)
  const sumB = summarize(b)
  if (sumA.usageEnd || sumB.usageEnd) {
    p(`- Final usage: ref \`${JSON.stringify({ in: sumA.usageEnd?.input_tokens, cacheCreate: sumA.usageEnd?.cache_creation_input_tokens, cacheRead: sumA.usageEnd?.cache_read_input_tokens, out: sumA.usageEnd?.output_tokens })}\` / ours \`${JSON.stringify({ in: sumB.usageEnd?.input_tokens, cacheCreate: sumB.usageEnd?.cache_creation_input_tokens, cacheRead: sumB.usageEnd?.cache_read_input_tokens, out: sumB.usageEnd?.output_tokens })}\``)
  }
  if (sumA.text || sumB.text) p(`- Text: ref \`${sumA.text.replace(/\n/g, ' ')}\` / ours \`${sumB.text.replace(/\n/g, ' ')}\``)
  p(`- Latency: ref ${a.durationMs} ms / ours ${b.durationMs} ms`)
}
const extra = oursRows.filter((_, index) => !used.has(index))
if (extra.length) {
  p()
  p('### Only in ours')
  for (const row of extra) p(`- #${row.seq} ${row.method} ${row.path} [${row.kind} · ${row.lane}]`)
}

p()
p('## Outcome')
// Work dirs under /tmp do not survive a sandbox reset, so outcomes come from the recorded Write calls.
function recordedWrites(records) {
  const files = new Map()
  for (const record of records) {
    const blocks = []
    for (const event of record.response?.sse ?? []) {
      const data = event.data ?? event
      if (data.type === 'content_block_start') blocks[data.index] = { ...data.content_block, json: '' }
      if (data.type === 'content_block_delta' && data.delta?.partial_json) blocks[data.index].json += data.delta.partial_json
    }
    for (const block of blocks) {
      if (block?.type !== 'tool_use' || block.name !== 'Write') continue
      try {
        const input = JSON.parse(block.json)
        if (input.file_path) files.set(input.file_path.split('/').at(-1), String(input.content ?? '').trim())
      } catch {}
    }
  }
  return files
}

const refWrites = recordedWrites(ref)
const oursWrites = recordedWrites(ours)
const fileNames = [...new Set([...refWrites.keys(), ...oursWrites.keys()])]
if (!fileNames.length) p('- No Write calls recorded on either side.')
for (const name of fileNames) {
  const a = refWrites.get(name)
  const b = oursWrites.get(name)
  const show = (value) => (value === undefined ? 'missing' : `\`${value.replace(/\n/g, '\\n').slice(0, 120)}\``)
  p(`- \`${name}\`: ref ${show(a)} / ours ${show(b)}${a === b ? ' (same)' : ''}`)
}
console.log(lines.join('\n'))
