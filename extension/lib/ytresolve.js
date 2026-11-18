// Turns a YouTube player response into directly downloadable stream URLs.
// The signature ("s" in signatureCipher) and the throttling "n" parameter are transformed with
// functions extracted from YouTube's player script by YouTube.js. The caller supplies the
// YouTube.js module (`lib`) with Platform.shim.eval already set, so this file runs unchanged in the
// extension's offscreen document and in Node tests.
//
// Order: 1) the formats the page itself received (the user's own session and PO token),
// 2) fresh player requests through Innertube with several clients until one isn't bot-blocked.

export const FALLBACK_CLIENTS = ['WEB', 'MWEB', 'TV', 'WEB_EMBEDDED']

// YouTube only hands an HLS manifest for regular (non-live) videos to Apple players; Chrome's web
// player gets formats/SABR instead. A WEB player request that identifies as desktop Safari
// (yt-dlp's "web_safari") and the iOS client both receive streamingData.hlsManifestUrl.
export const SAFARI_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15,gzip(gfe)'
export const HLS_CLIENTS = ['WEB', 'IOS']

/**
 * @param lib YouTube.js exports: { Innertube }
 * @param req { videoId, poToken?, visitorData? }
 * @param opts { fetch?, cache?, clients?: string[] }
 * @returns { url, client }
 */
export async function findHlsManifest(lib, req, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch.bind(globalThis)
  const yt = await lib.Innertube.create({
    fetch: fetchFn,
    cache: opts.cache,
    // A cached session would carry this user agent into the regular resolver (and vice versa).
    enable_session_cache: false,
    retrieve_player: false,
    generate_session_locally: true,
    po_token: req.poToken || undefined,
    visitor_data: req.visitorData || undefined,
    user_agent: SAFARI_UA,
  })
  const reasons = []
  for (const client of opts.clients || HLS_CLIENTS) {
    try {
      const info = await yt.getBasicInfo(req.videoId, { client })
      const url = info.streaming_data?.hls_manifest_url
      if (url) return { url, client }
      reasons.push(`${client}:${info.playability_status?.status || 'no hls'}`)
    } catch (e) {
      reasons.push(`${client}:${e.message}`)
    }
  }
  throw Object.assign(new Error('youtube_no_hls'), { detail: reasons.join(' | ') })
}

export function playerIdFromUrl(url) {
  return /\/s\/player\/([\w-]+)\//.exec(url || '')?.[1] || undefined
}

function hasStream(f) {
  return !!(f && (f.url || f.signatureCipher || f.cipher) && !f.otf && !f.drm)
}

function fromInnertubeFormat(f) {
  return {
    itag: f.itag,
    url: f.url || null,
    signatureCipher: f.signature_cipher || f.cipher || null,
    mimeType: f.mime_type || '',
    bitrate: f.bitrate || 0,
    width: f.width || 0,
    height: f.height || 0,
    qualityLabel: f.quality_label || '',
    contentLength: String(f.content_length || '0'),
    isDrc: !!f.is_drc,
    otf: !!f.is_type_otf,
    drm: !!f.drm_families?.length,
    audioTrack: f.audio_track ? { id: f.audio_track.id, displayName: f.audio_track.display_name, audioIsDefault: f.audio_track.audio_is_default } : null,
    _native: f,
  }
}

async function decipherAll(list, decipher) {
  const out = []
  for (const f of list.filter(hasStream)) {
    try {
      const url = await decipher(f)
      if (url) {
        const { _native, signatureCipher, cipher, ...rest } = f
        out.push({ ...rest, url })
      }
    } catch (e) {
      out.lastError = e
    }
  }
  return out
}

function probeTarget(formats, adaptive) {
  return adaptive.find((f) => f.mimeType.startsWith('video/')) || formats[0] || adaptive[0]
}

export async function probeUrl(fetchFn, url) {
  try {
    const res = await fetchFn(url, { headers: { Range: 'bytes=0-1' }, cache: 'no-store' })
    res.body?.cancel?.().catch?.(() => {})
    return res.status
  } catch {
    return 0
  }
}

/**
 * @param lib YouTube.js exports: { Innertube, Player }
 * @param req { videoId, playerUrl?, formats?, adaptiveFormats?, poToken?, visitorData? }
 * @param opts { fetch?, cache?, probe?: boolean, clients?: string[], log? }
 * @returns { source, formats, adaptiveFormats, title?, duration?, thumbnail?, isLive?, hlsManifestUrl? }
 */
export async function resolveYoutube(lib, req, opts = {}) {
  const fetchFn = opts.fetch || globalThis.fetch.bind(globalThis)
  const probe = opts.probe !== false
  const log = opts.log || (() => {})
  const playerId = playerIdFromUrl(req.playerUrl)
  const poToken = req.poToken || undefined
  const reasons = []

  const pageFormats = [...(req.formats || []), ...(req.adaptiveFormats || [])].filter(hasStream)
  if (pageFormats.length) {
    try {
      const player = await lib.Player.create(opts.cache, fetchFn, poToken, playerId)
      const nsigCache = new Map()
      const decipher = (f) => player.decipher(f.url || undefined, f.signatureCipher || undefined, f.cipher || undefined, nsigCache)
      const formats = await decipherAll(req.formats || [], decipher)
      const adaptiveFormats = await decipherAll(req.adaptiveFormats || [], decipher)
      if (formats.length || adaptiveFormats.length) {
        const target = probeTarget(formats, adaptiveFormats)
        const status = probe ? await probeUrl(fetchFn, target.url) : 206
        log('page formats', formats.length + adaptiveFormats.length, 'probe', status)
        if (status >= 200 && status < 300) return { source: 'page', formats, adaptiveFormats }
        reasons.push(`page:${status}`)
      } else reasons.push('page:decipher ' + (formats.lastError || adaptiveFormats.lastError)?.message)
    } catch (e) {
      reasons.push('page:' + e.message)
      log('page decipher failed', e)
    }
  }

  let yt
  try {
    yt = await lib.Innertube.create({
      fetch: fetchFn,
      cache: opts.cache,
      retrieve_player: true,
      generate_session_locally: true,
      po_token: poToken,
      visitor_data: req.visitorData || undefined,
      player_id: playerId,
    })
  } catch (e) {
    throw Object.assign(new Error('youtube_decipher'), { detail: 'innertube: ' + e.message })
  }

  for (const client of opts.clients || FALLBACK_CLIENTS) {
    try {
      const info = await yt.getBasicInfo(req.videoId, { client })
      const status = info.playability_status?.status
      if (status && status !== 'OK') {
        reasons.push(`${client}:${status} ${info.playability_status?.reason || ''}`.trim())
        continue
      }
      const sd = info.streaming_data
      const basic = info.basic_info || {}
      const decipher = (f) => f._native.decipher(yt.session.player)
      const formats = await decipherAll((sd?.formats || []).map(fromInnertubeFormat), decipher)
      const adaptiveFormats = await decipherAll((sd?.adaptive_formats || []).map(fromInnertubeFormat), decipher)
      const thumbs = basic.thumbnail || []
      const meta = {
        title: basic.title,
        duration: basic.duration,
        thumbnail: thumbs[0]?.url,
        isLive: !!basic.is_live,
        hlsManifestUrl: sd?.hls_manifest_url || null,
      }
      if (!formats.length && !adaptiveFormats.length) {
        if (meta.hlsManifestUrl) return { source: 'innertube:' + client, formats, adaptiveFormats, ...meta }
        reasons.push(`${client}:no formats`)
        continue
      }
      const pstatus = probe ? await probeUrl(fetchFn, probeTarget(formats, adaptiveFormats).url) : 206
      log(client, 'formats', formats.length + adaptiveFormats.length, 'probe', pstatus)
      if (pstatus >= 200 && pstatus < 300) return { source: 'innertube:' + client, formats, adaptiveFormats, ...meta }
      reasons.push(`${client}:${pstatus}`)
    } catch (e) {
      reasons.push(`${client}:${e.message}`)
    }
  }
  const blocked = reasons.some((r) => /LOGIN_REQUIRED|UNPLAYABLE|bot|:403|:429/i.test(r))
  throw Object.assign(new Error(blocked ? 'youtube_blocked' : 'youtube_decipher'), { detail: reasons.join(' | ') })
}
