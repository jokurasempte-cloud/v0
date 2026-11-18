import { parseXml, child, children } from './xml.js'
import { resolveUrl, parseIsoDuration } from './util.js'

export function isMpdText(text) {
  return typeof text === 'string' && /<MPD[\s>]/.test(text.slice(0, 4096))
}

function parseRange(value) {
  if (!value) return null
  const [start, end] = value.split('-').map((n) => parseInt(n, 10))
  if (!Number.isFinite(start)) return null
  return { offset: start, length: Number.isFinite(end) ? end - start + 1 : undefined }
}

function baseUrlOf(node, base) {
  const b = child(node, 'BaseURL')
  return b && b.text.trim() ? resolveUrl(b.text.trim(), base) : base
}

function fillTemplate(tpl, vars) {
  return tpl.replace(/\$(RepresentationID|Number|Bandwidth|Time|SubNumber)(?:%0(\d+)d)?\$|\$\$/g, (m, name, pad) => {
    if (m === '$$') return '$'
    const v = vars[name]
    if (v === undefined) return m
    const s = String(v)
    return pad ? s.padStart(parseInt(pad, 10), '0') : s
  })
}

function mergedTemplate(nodes) {
  const attrs = {}
  let timeline = null
  for (const n of nodes) {
    const t = child(n, 'SegmentTemplate')
    if (!t) continue
    Object.assign(attrs, t.attrs)
    const tl = child(t, 'SegmentTimeline')
    if (tl) timeline = tl
  }
  return Object.keys(attrs).length ? { attrs, timeline } : null
}

function segmentsFromTemplate(tpl, rep, base, periodDuration, mpdInfo) {
  const a = tpl.attrs
  const timescale = parseInt(a.timescale || '1', 10)
  const startNumber = parseInt(a.startNumber ?? '1', 10)
  const pto = parseInt(a.presentationTimeOffset || '0', 10)
  const vars = { RepresentationID: rep.id, Bandwidth: rep.bandwidth }
  const init = a.initialization ? { url: resolveUrl(fillTemplate(a.initialization, vars), base), range: null } : null
  const segments = []
  if (tpl.timeline) {
    let time = 0
    let number = startNumber
    const ss = children(tpl.timeline, 'S')
    for (let i = 0; i < ss.length; i++) {
      const s = ss[i]
      if (s.attrs.t !== undefined) time = parseInt(s.attrs.t, 10)
      const d = parseInt(s.attrs.d, 10)
      let r = parseInt(s.attrs.r || '0', 10)
      if (r < 0) {
        const next = ss[i + 1]
        const endTime = next?.attrs.t !== undefined ? parseInt(next.attrs.t, 10) : pto + Math.ceil(periodDuration * timescale)
        r = Math.max(0, Math.ceil((endTime - time) / d) - 1)
      }
      for (let k = 0; k <= r; k++) {
        segments.push({ url: resolveUrl(fillTemplate(a.media, { ...vars, Number: number, Time: time }), base), range: null, duration: d / timescale })
        time += d
        number++
      }
    }
  } else if (a.duration) {
    const dur = parseInt(a.duration, 10) / timescale
    let first = startNumber
    let count = periodDuration > 0 ? Math.ceil(periodDuration / dur) : 0
    if (mpdInfo.live) {
      const elapsed = (Date.now() - mpdInfo.availabilityStart) / 1000 - mpdInfo.periodStart
      const last = startNumber + Math.max(0, Math.floor(elapsed / dur) - 1)
      const window = Math.max(1, Math.floor((mpdInfo.timeShiftBufferDepth || 30) / dur))
      first = Math.max(startNumber, last - window + 1)
      count = last - first + 1
    }
    for (let n = 0; n < count; n++) {
      const number = first + n
      segments.push({
        url: resolveUrl(fillTemplate(a.media, { ...vars, Number: number, Time: Math.round((number - startNumber) * dur * timescale) }), base),
        range: null,
        duration: dur,
      })
    }
  }
  return { init, segments }
}

function segmentsFromList(list, base) {
  const initNode = child(list, 'Initialization')
  const init = initNode
    ? { url: resolveUrl(initNode.attrs.sourceURL || base, base), range: parseRange(initNode.attrs.range) }
    : null
  const timescale = parseInt(list.attrs.timescale || '1', 10)
  const dur = list.attrs.duration ? parseInt(list.attrs.duration, 10) / timescale : 0
  const segments = children(list, 'SegmentURL').map((s) => ({
    url: resolveUrl(s.attrs.media || base, base),
    range: parseRange(s.attrs.mediaRange),
    duration: dur,
  }))
  return { init, segments }
}

function trackKind(as, rep) {
  const mime = (rep.attrs.mimeType || as.attrs.mimeType || '').toLowerCase()
  const ct = (as.attrs.contentType || '').toLowerCase()
  const codecs = (rep.attrs.codecs || as.attrs.codecs || '').toLowerCase()
  if (ct === 'video' || mime.startsWith('video/')) return 'video'
  if (ct === 'audio' || mime.startsWith('audio/')) return 'audio'
  if (ct === 'text' || mime.startsWith('text/') || mime.includes('ttml') || /stpp|wvtt/.test(codecs)) return 'text'
  if (/avc|hvc|hev|vp0?9|av01/.test(codecs)) return 'video'
  if (/mp4a|opus|ac-3|ec-3|vorbis|flac/.test(codecs)) return 'audio'
  return 'unknown'
}

export function parseMpd(text, mpdUrl) {
  const mpd = parseXml(text)
  if (!mpd || mpd.name !== 'MPD') throw new Error('Not a DASH manifest')
  const live = mpd.attrs.type === 'dynamic'
  const mpdBase = baseUrlOf(mpd, mpdUrl)
  const periods = children(mpd, 'Period')
  const totalDuration = parseIsoDuration(mpd.attrs.mediaPresentationDuration)
  let best = periods[0]
  let bestDur = -1
  for (const p of periods) {
    const d = parseIsoDuration(p.attrs.duration) || (periods.length === 1 ? totalDuration : 0)
    if (d > bestDur) {
      best = p
      bestDur = d
    }
  }
  if (!best) throw new Error('MPD has no Period')
  const periodDuration = bestDur > 0 ? bestDur : totalDuration
  const mpdInfo = {
    live,
    availabilityStart: mpd.attrs.availabilityStartTime ? Date.parse(mpd.attrs.availabilityStartTime) : Date.now(),
    periodStart: parseIsoDuration(best.attrs.start),
    timeShiftBufferDepth: parseIsoDuration(mpd.attrs.timeShiftBufferDepth),
  }
  const periodBase = baseUrlOf(best, mpdBase)
  const result = { type: 'dash', live, duration: periodDuration, drm: false, video: [], audio: [], text: [], minimumUpdatePeriod: parseIsoDuration(mpd.attrs.minimumUpdatePeriod) }

  for (const as of children(best, 'AdaptationSet')) {
    const asBase = baseUrlOf(as, periodBase)
    const asDrm = children(as, 'ContentProtection').length > 0
    const role = child(as, 'Role')?.attrs.value || ''
    for (const repNode of children(as, 'Representation')) {
      const kind = trackKind(as, repNode)
      const repDrm = asDrm || children(repNode, 'ContentProtection').length > 0
      const repBase = baseUrlOf(repNode, asBase)
      const rep = {
        id: repNode.attrs.id || String(Math.random()),
        bandwidth: parseInt(repNode.attrs.bandwidth || '0', 10),
        width: parseInt(repNode.attrs.width || as.attrs.width || '0', 10),
        height: parseInt(repNode.attrs.height || as.attrs.height || '0', 10),
        codecs: repNode.attrs.codecs || as.attrs.codecs || '',
        mimeType: repNode.attrs.mimeType || as.attrs.mimeType || '',
        lang: as.attrs.lang || repNode.attrs.lang || '',
        label: child(as, 'Label')?.text.trim() || as.attrs.label || '',
        roleMain: role === 'main' || role === '',
        drm: repDrm,
      }
      rep.container = /webm/i.test(rep.mimeType) ? 'webm' : /ttml|vtt|text/i.test(rep.mimeType) ? 'text' : 'mp4'

      const tpl = mergedTemplate([best, as, repNode])
      const list = child(repNode, 'SegmentList') || child(as, 'SegmentList')
      let segs
      if (tpl && tpl.attrs.media) segs = segmentsFromTemplate(tpl, rep, repBase, periodDuration, mpdInfo)
      else if (list) segs = segmentsFromList(list, repBase)
      else {
        const sb = child(repNode, 'SegmentBase') || child(as, 'SegmentBase')
        const initNode = sb && child(sb, 'Initialization')
        segs = {
          init: null,
          segments: [{ url: repBase, range: null, duration: periodDuration, whole: true, indexRange: sb?.attrs.indexRange || null, initRange: initNode?.attrs.range || null }],
        }
      }
      rep.init = segs.init
      rep.segments = segs.segments
      if (repDrm) result.drm = true
      if (kind === 'video') result.video.push(rep)
      else if (kind === 'audio') result.audio.push(rep)
      else if (kind === 'text') result.text.push(rep)
    }
  }
  result.video.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)
  result.audio.sort((a, b) => b.bandwidth - a.bandwidth)
  return result
}
