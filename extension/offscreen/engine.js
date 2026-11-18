// Stream download engine: HLS (TS / fMP4, AES-128), DASH, chunked ranges.
// Runs in the offscreen document; independent of chrome.* APIs except for messaging done by the caller.
import { parsePlaylist, ivFromHex, ivFromSequence } from '../lib/hls.js'
import { parseMpd } from '../lib/dash.js'
import { mergeFmp4, isFragmentedMp4 } from '../lib/mp4.js'
import { concatBytes, sleep } from '../lib/util.js'

export class JobContext {
  constructor(id, plan, onProgress) {
    this.id = id
    this.plan = plan
    this.abort = new AbortController()
    this.stopped = false
    this.cancelled = false
    this.bytes = 0
    this.expectedBytes = 0
    this.done = 0
    this.total = 0
    this.recorded = 0
    this.startTime = Date.now()
    this.keys = new Map()
    this.onProgress = onProgress
    this.lastReport = 0
  }
  stop() {
    this.stopped = true
  }
  cancel() {
    this.cancelled = true
    this.abort.abort()
  }
  check() {
    if (this.cancelled) throw new Error('cancelled')
  }
  report(force = false) {
    const now = Date.now()
    if (!force && now - this.lastReport < 400) return
    this.lastReport = now
    const elapsed = Math.max(0.5, (now - this.startTime) / 1000)
    let progress = null
    if (!this.plan.live) {
      if (this.expectedBytes) progress = Math.min(0.999, this.bytes / this.expectedBytes)
      else if (this.total) progress = Math.min(0.999, this.done / this.total)
    }
    this.onProgress?.({ progress, bytes: this.bytes, speed: Math.round(this.bytes / elapsed), done: this.done, total: this.total, recorded: Math.round(this.recorded) })
  }
}

export async function fetchBytes(ctx, url, range = null, retries = ctx.plan.retries ?? 3) {
  let lastErr
  for (let attempt = 0; attempt <= retries; attempt++) {
    ctx.check()
    let received = 0
    try {
      const headers = {}
      if (range) headers.Range = `bytes=${range.offset}-${range.length != null ? range.offset + range.length - 1 : ''}`
      const res = await fetch(url, { credentials: 'include', signal: ctx.abort.signal, headers, cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const chunks = []
      if (res.body?.getReader) {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          received += value.byteLength
          ctx.bytes += value.byteLength
          ctx.report()
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer())
        chunks.push(buf)
        received = buf.byteLength
        ctx.bytes += buf.byteLength
      }
      let data = concatBytes(chunks)
      if (range && res.status === 200 && data.byteLength > (range.length ?? Infinity)) {
        data = data.subarray(range.offset, range.length != null ? range.offset + range.length : undefined)
      }
      return data
    } catch (e) {
      ctx.bytes -= received
      if (ctx.cancelled || e?.name === 'AbortError') throw new Error('cancelled')
      lastErr = e
      if (attempt < retries) await sleep(400 * 2 ** attempt)
    }
  }
  throw lastErr || new Error('fetch failed')
}

export async function fetchText(ctx, url) {
  const bytes = await fetchBytes(ctx, url)
  return new TextDecoder().decode(bytes)
}

async function pool(items, concurrency, worker, ctx) {
  const results = new Array(items.length)
  let next = 0
  let failed = null
  const run = async () => {
    while (next < items.length && !ctx.stopped && !failed) {
      const i = next++
      try {
        results[i] = await worker(items[i], i)
      } catch (e) {
        failed = failed || e
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency || 4, items.length)) }, run))
  if (failed) {
    if (failed.message === 'cancelled' || !ctx.stopped) {
      if (!contiguousPrefix(results).length || failed.message === 'cancelled') throw failed
      ctx.interrupted = true
    }
  }
  return contiguousPrefix(results)
}

function contiguousPrefix(arr) {
  const out = []
  for (const x of arr) {
    if (x === undefined) break
    out.push(x)
  }
  return out
}

async function decryptSegment(ctx, seg, data) {
  if (!seg.key || seg.key.method !== 'AES-128' || !seg.key.url) return data
  if (!ctx.keys.has(seg.key.url)) {
    ctx.keys.set(
      seg.key.url,
      fetchBytes(ctx, seg.key.url).then((raw) => crypto.subtle.importKey('raw', raw, { name: 'AES-CBC' }, false, ['decrypt'])),
    )
  }
  const key = await ctx.keys.get(seg.key.url)
  const iv = seg.key.iv ? ivFromHex(seg.key.iv) : ivFromSequence(seg.seq)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, data))
}

function waitOrStop(ctx, ms) {
  return new Promise((resolve) => {
    const start = Date.now()
    const tick = () => {
      if (ctx.stopped || ctx.cancelled || Date.now() - start >= ms) resolve()
      else setTimeout(tick, 200)
    }
    tick()
  })
}

async function loadMediaPlaylist(ctx, url, text) {
  let pl = parsePlaylist(text ?? (await fetchText(ctx, url)), url)
  if (pl.type === 'master') {
    const v = pl.variants[0]
    url = v.url
    pl = parsePlaylist(await fetchText(ctx, url), url)
  }
  return { pl, url }
}

export async function downloadHlsTrack(ctx, url, text) {
  let { pl, url: mediaUrl } = await loadMediaPlaylist(ctx, url, text)
  if (pl.drm) throw new Error('drm')
  const out = []
  let init = null
  const seen = new Set()
  const concurrency = ctx.plan.concurrency || 6

  const worker = async (seg) => {
    let data = await fetchBytes(ctx, seg.url, seg.range)
    data = await decryptSegment(ctx, seg, data)
    ctx.done++
    ctx.recorded += seg.duration
    ctx.report()
    return data
  }

  let failures = 0
  for (;;) {
    ctx.check()
    const fresh = pl.segments.filter((s) => !seen.has(s.seq))
    if (!init && fresh[0]?.map) {
      const m = fresh[0].map
      init = await fetchBytes(ctx, m.url, m.range)
      if (fresh[0].key?.method === 'AES-128' && fresh[0].key.iv) {
        try {
          init = await decryptSegment(ctx, { ...fresh[0] }, init)
        } catch {}
      }
    }
    for (const s of fresh) seen.add(s.seq)
    ctx.total += fresh.length
    let datas
    try {
      datas = await pool(fresh, concurrency, worker, ctx)
    } catch (e) {
      if (e.message === 'cancelled' || !out.length) throw e
      ctx.interrupted = true
      datas = []
    }
    out.push(...datas)
    if (!pl.live || pl.endList || ctx.stopped || ctx.interrupted) break
    await waitOrStop(ctx, Math.max(1000, (pl.targetDuration || 4) * 500))
    if (ctx.stopped) break
    try {
      pl = parsePlaylist(await fetchText(ctx, mediaUrl), mediaUrl)
      failures = 0
    } catch (e) {
      if (ctx.cancelled) throw e
      if (++failures > 5) break
    }
  }
  return { init, data: out, fmp4: pl.fmp4 || !!init }
}

function transmuxTs(segments) {
  const Transmuxer = globalThis.muxjs?.mp4?.Transmuxer
  if (!Transmuxer) throw new Error('transmuxer unavailable')
  const t = new Transmuxer({ remux: false })
  const out = { video: { init: null, data: [] }, audio: { init: null, data: [] } }
  t.on('data', (seg) => {
    const track = out[seg.type]
    if (!track) return
    if (!track.init && seg.initSegment?.byteLength) track.init = new Uint8Array(seg.initSegment)
    if (seg.data?.byteLength) track.data.push(new Uint8Array(seg.data))
  })
  for (const s of segments) {
    t.push(s)
    t.flush()
  }
  const build = (tr) => (tr.init && tr.data.length ? concatBytes([tr.init, ...tr.data]) : null)
  return { video: build(out.video), audio: build(out.audio) }
}

function result(parts, ext, mime, extras = []) {
  return { main: { parts, ext, mime }, extras }
}

export async function runHls(ctx) {
  const plan = ctx.plan
  const [video, audio] = await Promise.all([
    downloadHlsTrack(ctx, plan.url, plan.playlistText),
    plan.audioUrl && !plan.audioOnly ? downloadHlsTrack(ctx, plan.audioUrl) : null,
  ])
  if (!video.data.length) throw new Error('no segments downloaded')
  const keep = plan.audioOnly ? ['soun'] : undefined
  const inputs = []
  let canMerge = true
  const tsRaw = []

  const addTrack = (t, isSeparateAudio) => {
    if (t.fmp4) {
      inputs.push(concatBytes([t.init, ...t.data].filter(Boolean)))
      return
    }
    if (!plan.convertToMp4) {
      canMerge = false
      tsRaw.push({ data: t.data, isSeparateAudio })
      return
    }
    try {
      const tm = transmuxTs(t.data)
      if (tm.video && !isSeparateAudio) inputs.push(tm.video)
      if (tm.audio && (isSeparateAudio || !audio)) inputs.push(tm.audio)
      if (!tm.video && !tm.audio) throw new Error('empty transmux')
    } catch (e) {
      console.warn('[media-hunter] transmux failed, keeping MPEG-TS', e)
      canMerge = false
      tsRaw.push({ data: t.data, isSeparateAudio })
    }
  }
  addTrack(video, false)
  if (audio?.data.length) addTrack(audio, true)

  if (canMerge && inputs.length) {
    try {
      const parts = mergeFmp4(inputs, { keep })
      return result(parts, plan.audioOnly ? 'm4a' : 'mp4', plan.audioOnly ? 'audio/mp4' : 'video/mp4')
    } catch (e) {
      console.warn('[media-hunter] merge failed', e)
      if (inputs.length === 1) return result([inputs[0]], plan.audioOnly ? 'm4a' : 'mp4', 'video/mp4')
    }
  }
  const main = tsRaw.find((x) => !x.isSeparateAudio) || tsRaw[0]
  const extras = tsRaw.filter((x) => x !== main).map((x) => ({ parts: x.data, ext: 'ts', mime: 'video/mp2t', suffix: '.audio' }))
  if (!main) return result([inputs[0]], 'mp4', 'video/mp4', inputs.slice(1).map((b) => ({ parts: [b], ext: 'm4a', mime: 'audio/mp4', suffix: '.audio' })))
  return result(main.data, plan.audioOnly ? 'ts' : 'ts', 'video/mp2t', extras)
}

async function downloadRep(ctx, rep) {
  if (rep.drm) throw new Error('drm')
  const items = [rep.init, ...rep.segments].filter(Boolean)
  ctx.total += items.length
  const data = await pool(
    items,
    ctx.plan.concurrency || 6,
    async (seg) => {
      const d = await fetchBytes(ctx, seg.url, seg.range)
      ctx.done++
      ctx.recorded += seg.duration || 0
      ctx.report()
      return d
    },
    ctx,
  )
  return data
}

export async function runDash(ctx) {
  const plan = ctx.plan
  const text = plan.manifestText ?? (await fetchText(ctx, plan.url))
  let mpd = parseMpd(text, plan.url)
  const findReps = (m) => ({
    v: plan.videoRepId ? m.video.find((r) => r.id === plan.videoRepId) : null,
    a: plan.audioRepId ? m.audio.find((r) => r.id === plan.audioRepId) : null,
  })
  let { v, a } = findReps(mpd)
  if (!v && !a && !plan.audioOnly) v = mpd.video[0]
  if (!v && !a) a = mpd.audio[0]
  if (!v && !a) throw new Error('track not found')
  if (plan.audioOnly) v = null

  const collected = { v: [], a: [] }
  if (!mpd.live) {
    const [vd, ad] = await Promise.all([v ? downloadRep(ctx, v) : [], a ? downloadRep(ctx, a) : []])
    collected.v = vd
    collected.a = ad
  } else {
    const seen = new Set()
    let initDone = { v: false, a: false }
    while (!ctx.stopped) {
      ctx.check()
      const jobs = []
      for (const [k, rep] of [['v', v], ['a', a]]) {
        if (!rep) continue
        const fresh = rep.segments.filter((s) => !seen.has(s.url))
        for (const s of fresh) seen.add(s.url)
        const items = [!initDone[k] && rep.init, ...fresh].filter(Boolean)
        initDone[k] = true
        jobs.push(downloadRep(ctx, { ...rep, init: null, segments: items }).then((d) => collected[k].push(...d)))
      }
      await Promise.all(jobs)
      if (ctx.stopped || ctx.interrupted) break
      await waitOrStop(ctx, Math.max(2000, (mpd.minimumUpdatePeriod || 4) * 1000))
      if (ctx.stopped) break
      try {
        mpd = parseMpd(await fetchText(ctx, plan.url), plan.url)
        const r = findReps(mpd)
        v = v && (r.v || v)
        a = a && (r.a || a)
        if (!mpd.live) break
      } catch (e) {
        if (ctx.cancelled) throw e
      }
    }
  }

  const vBytes = collected.v.length ? concatBytes(collected.v) : null
  const aBytes = collected.a.length ? concatBytes(collected.a) : null
  return assembleTracks(vBytes, v?.container, aBytes, a?.container, plan.audioOnly)
}

function assembleTracks(vBytes, vContainer, aBytes, aContainer, audioOnly) {
  if (!vBytes && !aBytes) throw new Error('no data downloaded')
  const audioExt = aContainer === 'webm' ? 'weba' : 'm4a'
  if (!vBytes) return result([aBytes], audioExt, aContainer === 'webm' ? 'audio/webm' : 'audio/mp4')
  const vExt = vContainer === 'webm' ? 'webm' : 'mp4'
  if (!aBytes) return result([vBytes], vExt, `video/${vExt}`)
  const bothMp4 = vContainer !== 'webm' && aContainer !== 'webm' && isFragmentedMp4(vBytes) && isFragmentedMp4(aBytes)
  if (bothMp4) {
    try {
      return result(mergeFmp4([vBytes, aBytes]), 'mp4', 'video/mp4')
    } catch (e) {
      console.warn('[media-hunter] merge failed', e)
    }
  }
  return result([vBytes], vExt, `video/${vExt}`, [{ parts: [aBytes], ext: audioExt, mime: 'audio/mp4', suffix: '.audio' }])
}

async function headSize(ctx, url) {
  try {
    const res = await fetch(url, { method: 'HEAD', credentials: 'include', signal: ctx.abort.signal })
    return parseInt(res.headers.get('content-length') || '0', 10)
  } catch {
    return 0
  }
}

async function downloadChunked(ctx, part) {
  const size = part.size || (await headSize(ctx, part.url))
  if (!size) {
    ctx.total += 1
    const d = await fetchBytes(ctx, part.url)
    ctx.done++
    return d
  }
  ctx.expectedBytes += size
  const CHUNK = 8 * 1024 * 1024
  const ranges = []
  for (let off = 0; off < size; off += CHUNK) ranges.push({ offset: off, length: Math.min(CHUNK, size - off) })
  ctx.total += ranges.length
  const data = await pool(
    ranges,
    3,
    async (r) => {
      const d = await fetchBytes(ctx, part.url, r)
      ctx.done++
      return d
    },
    ctx,
  )
  return concatBytes(data)
}

export async function runChunked(ctx) {
  const { video, audio } = ctx.plan
  const [v, a] = await Promise.all([video ? downloadChunked(ctx, video) : null, audio ? downloadChunked(ctx, audio) : null])
  return assembleTracks(v, video?.container, a, audio?.container, !video)
}

export async function downloadSubtitle(ctx, sub) {
  if (sub.format === 'hls-vtt') {
    const { pl } = await loadMediaPlaylist(ctx, sub.url)
    const parts = []
    for (const seg of pl.segments) parts.push(new TextDecoder().decode(await fetchBytes(ctx, seg.url, seg.range)))
    const merged = parts
      .map((p, i) => (i === 0 ? p : p.replace(/^\uFEFF?WEBVTT[^\n]*\n(?:[^\n]+\n)*\n?/, '')))
      .join('\n')
      .replace(/^X-TIMESTAMP-MAP=.*\n/gm, '')
    return { text: merged, ext: 'vtt' }
  }
  const text = await fetchText(ctx, sub.url)
  return { text, ext: sub.format === 'ttml' ? 'ttml' : /^\s*\d+\s*\n\d\d:/.test(text) ? 'srt' : 'vtt' }
}

export async function runJob(ctx) {
  const plan = ctx.plan
  let out
  if (plan.type === 'hls') out = await runHls(ctx)
  else if (plan.type === 'dash') out = await runDash(ctx)
  else if (plan.type === 'chunked') out = await runChunked(ctx)
  else throw new Error('unknown plan ' + plan.type)
  for (const sub of plan.subtitles || []) {
    try {
      const s = await downloadSubtitle(ctx, sub)
      out.extras.push({ parts: [s.text], ext: s.ext, mime: 'text/vtt', suffix: '.' + String(sub.lang || 'sub').replace(/[^\w-]/g, '') })
    } catch (e) {
      console.warn('[media-hunter] subtitle failed', sub.url, e)
    }
  }
  out.partial = ctx.stopped || !!ctx.interrupted
  return out
}
