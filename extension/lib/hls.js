import { resolveUrl } from './util.js'

const DRM_KEYFORMATS = ['com.apple.streamingkeydelivery', 'com.widevine', 'urn:uuid:edef8ba9', 'com.microsoft.playready', 'urn:uuid:9a04f079']

export function parseAttributes(input) {
  const attrs = {}
  const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi
  let m
  while ((m = re.exec(input))) {
    let v = m[2]
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1)
    attrs[m[1].toUpperCase()] = v
  }
  return attrs
}

function isDrmKey(attrs) {
  const method = (attrs.METHOD || '').toUpperCase()
  if (method === 'NONE' || !method) return false
  if (method === 'SAMPLE-AES' || method === 'SAMPLE-AES-CTR' || method === 'SAMPLE-AES-CENC') return true
  const fmt = (attrs.KEYFORMAT || '').toLowerCase()
  return DRM_KEYFORMATS.some((d) => fmt.startsWith(d))
}

function parseByteRange(value, lastEnd) {
  const [len, off] = value.split('@')
  const length = parseInt(len, 10)
  const offset = off !== undefined ? parseInt(off, 10) : lastEnd
  return { offset, length }
}

export function isHlsText(text) {
  return typeof text === 'string' && text.trimStart().startsWith('#EXTM3U')
}

export function parsePlaylist(text, baseUrl) {
  if (!isHlsText(text)) throw new Error('Not an HLS playlist')
  const lines = text.split(/\r?\n/).map((l) => l.trim())
  const isMaster = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'))
  return isMaster ? parseMaster(lines, baseUrl) : parseMedia(lines, baseUrl)
}

function parseMaster(lines, baseUrl) {
  const variants = []
  const media = []
  let drm = false
  let pending = null
  for (const line of lines) {
    if (!line) continue
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pending = parseAttributes(line.slice(18))
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = parseAttributes(line.slice(13))
      media.push({
        type: (a.TYPE || '').toUpperCase(),
        groupId: a['GROUP-ID'] || '',
        lang: a.LANGUAGE || '',
        name: a.NAME || a.LANGUAGE || '',
        isDefault: a.DEFAULT === 'YES',
        autoselect: a.AUTOSELECT === 'YES',
        characteristics: a.CHARACTERISTICS || '',
        url: a.URI ? resolveUrl(a.URI, baseUrl) : null,
      })
    } else if (line.startsWith('#EXT-X-SESSION-KEY:')) {
      if (isDrmKey(parseAttributes(line.slice(19)))) drm = true
    } else if (pending && !line.startsWith('#')) {
      const [w, h] = (pending.RESOLUTION || '').split('x').map((n) => parseInt(n, 10))
      variants.push({
        url: resolveUrl(line, baseUrl),
        bandwidth: parseInt(pending['AVERAGE-BANDWIDTH'] || pending.BANDWIDTH || '0', 10),
        width: w || 0,
        height: h || 0,
        codecs: pending.CODECS || '',
        frameRate: parseFloat(pending['FRAME-RATE'] || '0') || 0,
        audioGroup: pending.AUDIO || '',
        subtitleGroup: pending.SUBTITLES || '',
      })
      pending = null
    }
  }
  const seen = new Set()
  const unique = variants.filter((v) => (seen.has(v.url) ? false : (seen.add(v.url), true)))
  unique.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)
  return { type: 'master', variants: unique, media, drm }
}

function parseMedia(lines, baseUrl) {
  const segments = []
  let targetDuration = 0
  let mediaSequence = 0
  let endList = false
  let playlistType = ''
  let drm = false
  let key = null
  let map = null
  let pendingDuration = null
  let pendingRange = null
  let lastRangeEnd = 0
  let discontinuity = false
  let seq = 0

  for (const line of lines) {
    if (!line) continue
    if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = parseFloat(line.slice(22)) || 0
    } else if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSequence = parseInt(line.slice(22), 10) || 0
      seq = mediaSequence
    } else if (line.startsWith('#EXT-X-PLAYLIST-TYPE:')) {
      playlistType = line.slice(21).toUpperCase()
    } else if (line === '#EXT-X-ENDLIST') {
      endList = true
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const a = parseAttributes(line.slice(11))
      const method = (a.METHOD || 'NONE').toUpperCase()
      if (isDrmKey(a)) drm = true
      key = method === 'NONE' ? null : { method, url: a.URI ? resolveUrl(a.URI, baseUrl) : null, iv: a.IV || null }
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = parseAttributes(line.slice(11))
      map = {
        url: resolveUrl(a.URI, baseUrl),
        range: a.BYTERANGE ? parseByteRange(a.BYTERANGE, 0) : null,
      }
    } else if (line.startsWith('#EXTINF:')) {
      pendingDuration = parseFloat(line.slice(8)) || 0
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      pendingRange = parseByteRange(line.slice(17), lastRangeEnd)
    } else if (line === '#EXT-X-DISCONTINUITY') {
      discontinuity = true
    } else if (!line.startsWith('#')) {
      const segment = {
        url: resolveUrl(line, baseUrl),
        duration: pendingDuration ?? 0,
        seq,
        key,
        map,
        range: pendingRange,
        discontinuity,
      }
      if (pendingRange) lastRangeEnd = pendingRange.offset + pendingRange.length
      segments.push(segment)
      seq++
      pendingDuration = null
      pendingRange = null
      discontinuity = false
    }
  }

  const duration = segments.reduce((s, x) => s + x.duration, 0)
  const live = !endList && playlistType !== 'VOD'
  const fmp4 = segments.some((s) => s.map) || segments.some((s) => /\.(m4s|mp4|cmf[va])(\?|$)/i.test(s.url))
  return { type: 'media', segments, targetDuration, mediaSequence, endList, playlistType, drm, duration, live, fmp4 }
}

export function ivFromSequence(seq) {
  const iv = new Uint8Array(16)
  const view = new DataView(iv.buffer)
  view.setUint32(12, seq >>> 0)
  view.setUint32(8, Math.floor(seq / 0x100000000) >>> 0)
  return iv
}

export function ivFromHex(hex) {
  const clean = hex.replace(/^0x/i, '').padStart(32, '0')
  const iv = new Uint8Array(16)
  for (let i = 0; i < 16; i++) iv[i] = parseInt(clean.substr(i * 2, 2), 16)
  return iv
}
