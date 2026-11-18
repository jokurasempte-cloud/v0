import { parsePlaylist, isHlsText } from '../lib/hls.js'
import { parseMpd, isMpdText } from '../lib/dash.js'
import { uid, extFromUrl, fileNameFromUrl, hostOf, domainMatches, qualityLabel, VIDEO_EXTS, AUDIO_EXTS, SEGMENT_EXTS } from '../lib/util.js'
import { getSettings } from '../lib/settings.js'
import * as store from './store.js'
import { ensureRefererRule, fetchText } from './net.js'
import { sendToOffscreen } from './downloads.js'

const HLS_MIMES = ['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl', 'audio/x-mpegurl', 'application/mpegurl', 'video/mpegurl', 'video/x-mpegurl']
const DASH_MIMES = ['application/dash+xml', 'video/vnd.mpeg.dash.mpd']
const IGNORED_HOSTS = ['googlevideo.com', 'doubleclick.net', 'googlesyndication.com', 'imasdk.googleapis.com']
const inflight = new Set()

function header(headers, name) {
  const h = headers?.find((x) => x.name.toLowerCase() === name)
  return h ? h.value : ''
}

function mimeToExt(mime) {
  const map = {
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/quicktime': 'mov', 'video/x-flv': 'flv',
    'video/ogg': 'ogv', 'video/3gpp': '3gp', 'video/x-msvideo': 'avi', 'video/x-ms-wmv': 'wmv', 'video/mpeg': 'mpg',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
    'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/flac': 'flac', 'audio/webm': 'weba',
  }
  return map[mime] || ''
}

export function classify({ url, mime, ext, size, status, contentRange }) {
  mime = (mime || '').split(';')[0].trim().toLowerCase()
  if (HLS_MIMES.includes(mime) || ext === 'm3u8') return { kind: 'hls' }
  if (DASH_MIMES.includes(mime) || ext === 'mpd') return { kind: 'dash' }
  if (mime === 'video/mp2t' || mime === 'video/iso.segment' || SEGMENT_EXTS.includes(ext)) return null
  if (/[?&](range|bytestart|byterange)=/i.test(url) || /\/(seg|chunk|frag(ment)?)[-_]?\d+/i.test(url)) return null
  let total = size
  if (status === 206 && contentRange) {
    const m = /bytes (\d+)-\d+\/(\d+)/.exec(contentRange)
    if (m && parseInt(m[1], 10) > 0) return null
    if (m) total = parseInt(m[2], 10)
  }
  const isVideo = mime.startsWith('video/') || VIDEO_EXTS.includes(ext)
  const isAudio = mime.startsWith('audio/') || AUDIO_EXTS.includes(ext)
  if (!isVideo && !isAudio) return null
  if (mime && !mime.startsWith('video/') && !mime.startsWith('audio/') && !['application/octet-stream', 'binary/octet-stream', 'application/mp4', 'application/x-mpegurl'].includes(mime)) return null
  return { kind: 'file', audioOnly: !isVideo && isAudio, ext: ext || mimeToExt(mime) || (isAudio ? 'mp3' : 'mp4'), size: total || 0, mime }
}

async function allowed(url, tabId) {
  const settings = await getSettings()
  const host = hostOf(url)
  if (IGNORED_HOSTS.some((h) => domainMatches(host, h))) return null
  if (settings.ignoredDomains.some((d) => domainMatches(host, d))) return null
  if (tabId >= 0) {
    const tab = await store.getTab(tabId)
    const pageHost = hostOf(tab?.pageUrl || '')
    if (pageHost && settings.ignoredDomains.some((d) => domainMatches(pageHost, d))) return null
  }
  return settings
}

async function pageUrlOf(tabId, fallback) {
  const t = await store.getTab(tabId)
  if (t?.pageUrl) return t.pageUrl
  try {
    const tab = await chrome.tabs.get(tabId)
    if (tab?.url) {
      await store.setPageInfo(tabId, { pageUrl: tab.url, pageTitle: tab.title })
      return tab.url
    }
  } catch {}
  return fallback || ''
}

export async function onHeadersReceived(details) {
  if (details.tabId < 0 || details.method !== 'GET') return
  if (details.statusCode >= 400 || (details.statusCode >= 300 && details.statusCode < 400)) return
  const url = details.url
  if (!/^https?:/.test(url)) return
  const mime = header(details.responseHeaders, 'content-type')
  const size = parseInt(header(details.responseHeaders, 'content-length') || '0', 10)
  const c = classify({ url, mime, ext: extFromUrl(url), size, status: details.statusCode, contentRange: header(details.responseHeaders, 'content-range') })
  if (!c) return
  const settings = await allowed(url, details.tabId)
  if (!settings) return
  const pageUrl = await pageUrlOf(details.tabId, details.documentUrl || details.initiator)
  await ensureRefererRule(url, pageUrl)

  if (c.kind === 'hls') return detectHls(details.tabId, url, { pageUrl, frameUrl: details.documentUrl })
  if (c.kind === 'dash') return detectDash(details.tabId, url, { pageUrl, frameUrl: details.documentUrl })
  if (c.audioOnly && !settings.includeAudioFiles) return
  if (c.size && c.size < settings.minSizeKB * 1024) return
  const tab = await store.getTab(details.tabId)
  if (c.audioOnly && tab?.media.some((m) => m.kind === 'hls' || m.kind === 'dash')) return
  await store.upsertMedia(details.tabId, {
    id: uid('m'),
    key: store.stripQuery(url) + '|' + c.size,
    kind: 'file',
    source: 'network',
    url,
    pageUrl,
    frameUrl: details.documentUrl || '',
    title: fileNameFromUrl(url),
    mime: c.mime,
    ext: c.ext,
    size: c.size,
    audioOnly: c.audioOnly,
    detectedAt: Date.now(),
  })
}

// `extra` overrides entry fields (e.g. a stable key and title for YouTube's own manifests, whose
// URLs change on every player request).
export async function detectHls(tabId, url, { pageUrl, frameUrl, text, source = 'network', extra = null } = {}) {
  const flightKey = tabId + '|' + url
  if (!text && inflight.has(flightKey)) return
  if (!text && !extra?.key && (await store.isChildUrl(tabId, url))) return
  const tab = await store.getTab(tabId)
  if (!text && !extra?.key && tab?.media.some((m) => m.key === store.stripQuery(url) && m.kind === 'hls')) return
  inflight.add(flightKey)
  try {
    const body = text ?? (await fetchText(url))
    if (!isHlsText(body)) return
    const pl = parsePlaylist(body, url)
    const entry = {
      id: uid('m'),
      key: extra?.key || (text ? 'blob:' + hashString(body) : store.stripQuery(url)),
      kind: 'hls',
      source,
      url,
      pageUrl,
      frameUrl: frameUrl || '',
      title: fileNameFromUrl(url),
      ext: 'mp4',
      detectedAt: Date.now(),
      playlistText: text && body.length < 400000 ? body : undefined,
    }
    if (pl.type === 'master') {
      if (!pl.variants.length) return
      await store.addChildUrls(tabId, [...pl.variants.map((v) => v.url), ...pl.media.filter((m) => m.url).map((m) => m.url)])
      entry.hlsType = 'master'
      entry.drm = pl.drm
      entry.variants = pl.variants.map((v, i) => ({
        id: 'v' + i,
        url: v.url,
        width: v.width,
        height: v.height,
        bandwidth: v.bandwidth,
        codecs: v.codecs,
        audioGroup: v.audioGroup,
        subtitleGroup: v.subtitleGroup,
        label: qualityLabel(v.height, v.width) || (v.bandwidth ? Math.round(v.bandwidth / 1000) + ' kbps' : 'auto'),
        audioOnly: !v.height && /mp4a|ac-3|ec-3|opus/.test(v.codecs) && !/avc|hvc|hev|vp|av01/.test(v.codecs),
      }))
      entry.audioTracks = pl.media
        .filter((m) => m.type === 'AUDIO' && m.url)
        .map((m, i) => ({ id: 'a' + i, url: m.url, lang: m.lang, name: m.name, groupId: m.groupId, isDefault: m.isDefault, original: /main|original/i.test(m.characteristics) || m.isDefault }))
      entry.subtitles = pl.media
        .filter((m) => m.type === 'SUBTITLES' && m.url)
        .map((m, i) => ({ id: 's' + i, url: m.url, lang: m.lang, name: m.name, groupId: m.groupId, format: 'hls-vtt' }))
      const top = entry.variants[0]
      entry.width = top.width
      entry.height = top.height
      entry.audioOnly = entry.variants.every((v) => v.audioOnly)
      try {
        const child = parsePlaylist(await fetchText(entry.variants[entry.variants.length - 1].url), entry.variants[entry.variants.length - 1].url)
        if (child.type === 'media') {
          entry.duration = child.duration
          entry.live = child.live
          entry.drm = entry.drm || child.drm
          entry.size = top.bandwidth && !child.live ? Math.round((top.bandwidth * child.duration) / 8) : 0
          entry.sizeApprox = true
        }
      } catch {}
    } else {
      if (!pl.segments.length) return
      entry.hlsType = 'media'
      entry.drm = pl.drm
      entry.duration = pl.duration
      entry.live = pl.live
      entry.variants = [{ id: 'v0', url, label: 'auto' }]
      const audioish = pl.segments.every((s) => /\.(aac|mp3|m4a|ac3)(\?|$)/i.test(s.url))
      entry.audioOnly = audioish
      if (!extra?.key && tab?.media.some((m) => m.kind === 'hls' && m.hlsType === 'master')) return
    }
    await store.upsertMedia(tabId, withExtra(entry, extra))
  } catch (e) {
    console.debug('[media-hunter] hls detect failed', url, e?.message)
  } finally {
    inflight.delete(flightKey)
  }
}

export async function detectDash(tabId, url, { pageUrl, frameUrl, text, source = 'network', extra = null } = {}) {
  const flightKey = tabId + '|' + url
  if (!text && inflight.has(flightKey)) return
  const tab = await store.getTab(tabId)
  if (!text && !extra?.key && tab?.media.some((m) => m.key === store.stripQuery(url) && m.kind === 'dash')) return
  inflight.add(flightKey)
  try {
    const body = text ?? (await fetchText(url))
    if (!isMpdText(body)) return
    const mpd = parseMpd(body, url)
    if (!mpd.video.length && !mpd.audio.length) return
    const seen = new Set()
    const variants = []
    for (const r of mpd.video) {
      const k = `${r.height}|${r.container}|${r.codecs.split('.')[0]}`
      if (seen.has(k)) continue
      seen.add(k)
      variants.push({
        id: 'r:' + r.id,
        repId: r.id,
        width: r.width,
        height: r.height,
        bandwidth: r.bandwidth,
        codecs: r.codecs,
        container: r.container,
        label: (qualityLabel(r.height, r.width) || 'video') + (r.container === 'webm' ? ' webm' : ''),
      })
    }
    const audioByLang = new Map()
    for (const r of mpd.audio) {
      const k = (r.lang || 'und') + '|' + r.container
      const prev = audioByLang.get(k)
      if (!prev || r.bandwidth > prev.bandwidth) audioByLang.set(k, r)
    }
    const audioTracks = [...audioByLang.values()].map((r) => ({
      id: 'r:' + r.id,
      repId: r.id,
      lang: r.lang,
      name: r.label || r.lang || 'audio',
      bandwidth: r.bandwidth,
      container: r.container,
      original: r.roleMain,
      isDefault: r.roleMain,
    }))
    const subtitles = mpd.text
      .filter((r) => r.segments.length === 1 && r.segments[0].whole)
      .map((r) => ({ id: 'r:' + r.id, url: r.segments[0].url, lang: r.lang, name: r.label || r.lang, format: /vtt/i.test(r.mimeType + r.codecs) ? 'vtt' : 'ttml' }))

    const audioOnly = !variants.length
    if (audioOnly) {
      for (const a of audioTracks) variants.push({ id: a.id, repId: a.repId, bandwidth: a.bandwidth, label: `${a.name} ${Math.round(a.bandwidth / 1000)} kbps`, audioOnly: true, container: a.container })
    }
    const top = variants[0]
    const audioBw = audioTracks[0]?.bandwidth || 0
    await store.upsertMedia(tabId, withExtra({
      id: uid('m'),
      key: text ? 'blob:' + hashString(body) : store.stripQuery(url),
      kind: 'dash',
      source,
      url,
      pageUrl,
      frameUrl: frameUrl || '',
      title: fileNameFromUrl(url),
      ext: top.container === 'webm' ? 'webm' : 'mp4',
      drm: mpd.drm,
      live: mpd.live,
      duration: mpd.duration,
      width: top.width,
      height: top.height,
      size: !mpd.live && mpd.duration ? Math.round(((top.bandwidth + (audioOnly ? 0 : audioBw)) * mpd.duration) / 8) : 0,
      sizeApprox: true,
      variants,
      audioTracks: audioOnly ? [] : audioTracks,
      subtitles,
      audioOnly,
      detectedAt: Date.now(),
      manifestText: text && body.length < 400000 ? body : undefined,
    }, extra))
  } catch (e) {
    console.debug('[media-hunter] dash detect failed', url, e?.message)
  } finally {
    inflight.delete(flightKey)
  }
}

function withExtra(entry, extra) {
  if (!extra) return entry
  const out = { ...entry }
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '' && !(k === 'duration' && out.duration)) out[k] = v
  return out
}

export function hashString(s) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

export async function onDomMedia(tabId, frameUrl, payload) {
  const settings = await getSettings()
  if (!settings.detectDom) return
  if (payload.page) await store.setPageInfo(tabId, payload.page.isTop ? payload.page : { thumbnail: payload.page.thumbnail })
  const pageUrl = await pageUrlOf(tabId, frameUrl)
  for (const item of payload.items || []) {
    const url = item.url
    if (!/^https?:/.test(url)) continue
    if (!(await allowed(url, tabId))) continue
    const ext = extFromUrl(url)
    if (ext === 'm3u8') {
      await detectHls(tabId, url, { pageUrl, frameUrl, source: 'dom' })
      continue
    }
    if (ext === 'mpd') {
      await detectDash(tabId, url, { pageUrl, frameUrl, source: 'dom' })
      continue
    }
    await ensureRefererRule(url, pageUrl)
    const tab = await store.getTab(tabId)
    const existing = tab?.media.find((m) => m.kind === 'file' && store.stripQuery(m.url) === store.stripQuery(url))
    if (existing) {
      await store.upsertMedia(tabId, { key: existing.key, thumbnail: item.poster, duration: item.duration, width: item.width, height: item.height })
      continue
    }
    const audioOnly = item.tag === 'audio' || AUDIO_EXTS.includes(ext)
    if (audioOnly && !settings.includeAudioFiles) continue
    await store.upsertMedia(tabId, {
      id: uid('m'),
      key: store.stripQuery(url) + '|dom',
      kind: 'file',
      source: 'dom',
      url,
      pageUrl,
      frameUrl,
      title: item.title || fileNameFromUrl(url),
      ext: ext || (audioOnly ? 'mp3' : 'mp4'),
      thumbnail: item.poster,
      duration: item.duration,
      width: item.width,
      height: item.height,
      audioOnly,
      detectedAt: Date.now(),
    })
  }
  for (const track of payload.tracks || []) {
    const tab = await store.getTab(tabId)
    if (!tab) continue
    for (const m of tab.media.filter((x) => x.kind === 'file' && x.source === 'dom' && x.url === track.mediaUrl)) {
      const subs = m.subtitles || []
      if (subs.some((s) => s.url === track.url)) continue
      await store.upsertMedia(tabId, { key: m.key, subtitles: [...subs, { id: 's' + subs.length, url: track.url, lang: track.lang, name: track.label || track.lang, format: 'vtt' }] })
    }
  }
}

export async function onPlaylistText(tabId, frameUrl, { text, baseUrl }) {
  const settings = await getSettings()
  if (!settings.detectBlobPlaylists) return
  const pageUrl = await pageUrlOf(tabId, frameUrl)
  if (isHlsText(text)) return detectHls(tabId, baseUrl || pageUrl, { pageUrl, frameUrl, text, source: 'blob' })
  if (isMpdText(text)) return detectDash(tabId, baseUrl || pageUrl, { pageUrl, frameUrl, text, source: 'blob' })
}

const ytRequests = new Map()
const YT_RESOLVE_TIMEOUT = 60000
const YT_HLS_TIMEOUT = 30000

function ytRequestSignature(data) {
  const first = data.adaptiveFormats?.[0] || data.formats?.[0]
  return JSON.stringify([data.videoId, data.formats?.length || 0, data.adaptiveFormats?.length || 0, first?.url || first?.signatureCipher || '', !!data.poToken])
}

async function resolveInOffscreen(data) {
  const request = {
    videoId: data.videoId,
    playerUrl: data.playerUrl || '',
    poToken: data.poToken || '',
    visitorData: data.visitorData || '',
    formats: data.formats || [],
    adaptiveFormats: data.adaptiveFormats || [],
  }
  let timer
  const timeout = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('youtube_decipher')), YT_RESOLVE_TIMEOUT)))
  try {
    const res = await Promise.race([sendToOffscreen({ type: 'ytResolve', request }), timeout])
    if (res?.ok) return { result: res.result }
    console.warn('[media-hunter] YouTube resolve failed:', res?.error, res?.detail)
    return { error: res?.error === 'youtube_blocked' ? 'youtube_blocked' : 'youtube_decipher' }
  } catch (e) {
    console.warn('[media-hunter] YouTube resolve failed:', e?.message || e)
    return { error: 'youtube_decipher' }
  } finally {
    clearTimeout(timer)
  }
}

async function lookupHlsInOffscreen(data) {
  let timer
  const timeout = new Promise((resolve) => (timer = setTimeout(() => resolve(null), YT_HLS_TIMEOUT)))
  try {
    const res = await Promise.race([sendToOffscreen({ type: 'ytHls', request: { videoId: data.videoId, poToken: data.poToken || '', visitorData: data.visitorData || '' } }), timeout])
    if (res?.ok) return res.result?.url || null
    if (res) console.debug('[media-hunter] YouTube HLS lookup failed:', res.error, res.detail)
    return null
  } catch (e) {
    console.debug('[media-hunter] YouTube HLS lookup failed:', e?.message || e)
    return null
  } finally {
    clearTimeout(timer)
  }
}

// YouTube's own HLS / DASH manifests for a video, listed next to the FMT (format list) entry.
async function addYoutubeManifests(tabId, base, { hlsUrl, dashUrl, pageUrl, frameUrl }) {
  const extra = { videoId: base.videoId, title: base.title, pageTitle: base.pageTitle, thumbnail: base.thumbnail, duration: base.duration }
  let added = false
  if (hlsUrl) {
    await ensureRefererRule(hlsUrl, pageUrl)
    await detectHls(tabId, hlsUrl, { pageUrl, frameUrl, source: 'youtube', extra: { ...extra, key: 'yt-hls:' + base.videoId } })
  }
  if (dashUrl) {
    await ensureRefererRule(dashUrl, pageUrl)
    await detectDash(tabId, dashUrl, { pageUrl, frameUrl, source: 'youtube', extra: { ...extra, key: 'yt-dash:' + base.videoId } })
  }
  const media = (await store.getTab(tabId))?.media || []
  for (const k of ['yt-hls:', 'yt-dash:']) if (media.some((m) => m.key === k + base.videoId)) added = true
  return added
}

export async function onYoutube(tabId, frameUrl, data) {
  if (!data?.videoId) return
  const pageUrl = await pageUrlOf(tabId, frameUrl)
  const settings = await getSettings()
  const key = 'yt:' + data.videoId
  await store.removeMedia(tabId, (m) => m.source === 'youtube' && m.videoId !== data.videoId)
  const base = { key, kind: 'youtube', source: 'youtube', videoId: data.videoId, url: pageUrl, pageUrl, title: data.title, pageTitle: data.title, thumbnail: data.thumbnail, duration: data.duration }

  // Live streams only have usable manifests; their adaptive formats are live segments.
  if (data.isLive && (data.hlsManifestUrl || data.dashManifestUrl)) {
    await addYoutubeManifests(tabId, base, { hlsUrl: data.hlsManifestUrl, dashUrl: data.dashManifestUrl, pageUrl, frameUrl })
    return
  }

  let failure = null
  let hlsUrl = data.hlsManifestUrl || null
  let hlsLookup = null
  if (settings.youtubeDecipher !== false) {
    const reqKey = tabId + ':' + data.videoId
    const signature = ytRequestSignature(data)
    if (ytRequests.get(reqKey) === signature) return
    ytRequests.set(reqKey, signature)
    if (ytRequests.size > 200) ytRequests.delete(ytRequests.keys().next().value)
    if (!hlsUrl) hlsLookup = lookupHlsInOffscreen(data)
    const existing = (await store.getTab(tabId))?.media.find((m) => m.key === key)
    if (!existing?.variants?.length) await store.upsertMedia(tabId, { id: uid('m'), ...base, resolving: true, unsupported: false, detectedAt: Date.now() })
    const { result, error } = await resolveInOffscreen(data)
    // The user may have navigated away while the player script was being processed.
    if (!(await store.getTab(tabId))?.media.some((m) => m.key === key)) return
    if (result) {
      hlsUrl = hlsUrl || result.hlsManifestUrl || null
      data = { ...data, formats: result.formats, adaptiveFormats: result.adaptiveFormats, isLive: data.isLive || result.isLive }
      for (const k of ['title', 'thumbnail', 'duration']) if (!base[k] && result[k]) base[k] = result[k]
      if (!base.pageTitle) base.pageTitle = base.title
    } else failure = error
  }

  await addYoutubeFormats(tabId, data, base, failure, pageUrl)
  const firstHls = hlsUrl || (await hlsLookup)
  if (!(await store.getTab(tabId))?.media.some((m) => m.key === key)) return
  let added = await addYoutubeManifests(tabId, base, { hlsUrl: firstHls, dashUrl: data.dashManifestUrl, pageUrl, frameUrl })
  // The page's / resolver's manifest URL can be unusable (403, empty); ask the HLS clients instead.
  const hasHls = async () => (await store.getTab(tabId))?.media.some((m) => m.key === 'yt-hls:' + data.videoId)
  if (hlsUrl && settings.youtubeDecipher !== false && !(await hasHls())) {
    const lookedUp = await (hlsLookup || lookupHlsInOffscreen(data))
    if (lookedUp && lookedUp !== hlsUrl && (await store.getTab(tabId))?.media.some((m) => m.key === key)) {
      added = (await addYoutubeManifests(tabId, base, { hlsUrl: lookedUp, pageUrl, frameUrl })) || added
    }
  }
  // A format list that could not be resolved is only worth showing when nothing else works.
  if (added) await store.removeMedia(tabId, (m) => m.key === key && m.unsupported)
}

async function addYoutubeFormats(tabId, data, base, failure, pageUrl) {
  const usable = (f) => f.url && !f.otf && !f.drm
  const progressive = (data.formats || []).filter(usable)
  const adaptiveVideo = (data.adaptiveFormats || []).filter((f) => usable(f) && f.mimeType.startsWith('video/'))
  const adaptiveAudio = (data.adaptiveFormats || []).filter((f) => usable(f) && f.mimeType.startsWith('audio/') && !f.isDrc)
  const variants = []
  for (const f of adaptiveVideo) {
    const container = f.mimeType.includes('webm') ? 'webm' : 'mp4'
    variants.push({ id: 'y' + f.itag, url: f.url, width: f.width, height: f.height, bandwidth: f.bitrate, size: +f.contentLength || 0, codecs: f.mimeType, container, label: (f.qualityLabel || qualityLabel(f.height)) + (container === 'webm' ? ' webm' : ''), adaptive: true })
  }
  for (const f of progressive) {
    variants.push({ id: 'y' + f.itag, url: f.url, width: f.width, height: f.height, bandwidth: f.bitrate, size: +f.contentLength || 0, codecs: f.mimeType, container: f.mimeType.includes('webm') ? 'webm' : 'mp4', label: (f.qualityLabel || qualityLabel(f.height)) + ' (A+V)', adaptive: false })
  }
  const audioTracks = adaptiveAudio.map((f) => ({
    id: 'y' + f.itag,
    url: f.url,
    lang: f.audioTrack?.id?.split('.')[0] || '',
    name: f.audioTrack?.displayName || `${f.mimeType.includes('webm') ? 'opus' : 'aac'} ${Math.round((f.bitrate || 0) / 1000)} kbps`,
    bandwidth: f.bitrate,
    size: +f.contentLength || 0,
    container: f.mimeType.includes('webm') ? 'webm' : 'mp4',
    original: !!f.audioTrack?.audioIsDefault,
    isDefault: !!f.audioTrack?.audioIsDefault,
  }))
  audioTracks.sort((a, b) => (a.container === 'mp4' ? -1 : 1) - (b.container === 'mp4' ? -1 : 1) || b.bandwidth - a.bandwidth)
  variants.sort((a, b) => (b.height || 0) - (a.height || 0) || (a.container === 'mp4' ? -1 : 1) - (b.container === 'mp4' ? -1 : 1))
  for (const v of [...variants, ...audioTracks]) await ensureRefererRule(v.url, pageUrl)
  if (!variants.length && !audioTracks.length) {
    const reason = failure || (data.playability && data.playability !== 'OK' ? 'youtube_blocked' : 'unsupported')
    await store.upsertMedia(tabId, { id: uid('m'), ...base, resolving: false, unsupported: true, unsupportedReason: reason, detectedAt: Date.now() })
    return
  }
  const top = variants[0]
  await store.upsertMedia(tabId, {
    id: uid('m'),
    ...base,
    resolving: false,
    unsupported: false,
    unsupportedReason: 'none',
    resolvedAt: Date.now(),
    width: top?.width,
    height: top?.height,
    size: (top?.size || 0) + (top?.adaptive ? audioTracks[0]?.size || 0 : 0),
    ext: 'mp4',
    variants,
    audioTracks,
    live: !!data.isLive,
    detectedAt: Date.now(),
  })
}
