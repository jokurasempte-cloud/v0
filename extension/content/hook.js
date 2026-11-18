// Runs in the page's MAIN world. Reports playlists created as blob: URLs and
// YouTube player responses to the isolated content script via postMessage.
;(() => {
  if (window.__mediaHunterHook) return
  Object.defineProperty(window, '__mediaHunterHook', { value: true })

  const post = (type, payload) => {
    try {
      window.postMessage({ __mediaHunter: true, type, payload }, location.origin === 'null' ? '*' : location.origin)
    } catch {}
  }

  const origCreate = URL.createObjectURL
  URL.createObjectURL = function (obj) {
    const url = origCreate.apply(this, arguments)
    try {
      if (obj instanceof Blob && obj.size > 10 && obj.size < 5_000_000 && !/^(video|audio|image|font)\//.test(obj.type)) {
        obj
          .slice(0, 512)
          .text()
          .then((head) => {
            const h = head.trimStart()
            if (h.startsWith('#EXTM3U') || /<MPD[\s>]/.test(h)) obj.text().then((text) => post('playlistText', { text, baseUrl: location.href }))
          })
          .catch(() => {})
      }
    } catch {}
    return url
  }

  if (!/(^|\.)youtube\.com$/.test(location.hostname)) return

  const pickFormat = (f) => ({
    itag: f.itag,
    url: f.url || null,
    signatureCipher: f.signatureCipher || f.cipher || null,
    isDrc: !!f.isDrc,
    otf: f.type === 'FORMAT_STREAM_TYPE_OTF',
    drm: !!f.drmFamilies?.length,
    mimeType: f.mimeType || '',
    bitrate: f.bitrate || 0,
    width: f.width || 0,
    height: f.height || 0,
    qualityLabel: f.qualityLabel || '',
    contentLength: f.contentLength || '0',
    audioTrack: f.audioTrack ? { id: f.audioTrack.id, displayName: f.audioTrack.displayName, audioIsDefault: f.audioTrack.audioIsDefault } : null,
  })

  const cfg = (key) => {
    try {
      return window.ytcfg?.get?.(key) ?? window.ytcfg?.data_?.[key]
    } catch {
      return undefined
    }
  }
  const playerUrl = () => {
    const src = cfg('PLAYER_JS_URL') || document.querySelector('script[src*="/s/player/"][src*="base.js"]')?.getAttribute('src') || ''
    try {
      return src ? new URL(src, location.href).href : ''
    } catch {
      return ''
    }
  }
  // Content PO tokens are bound to the video id; the web player sends them in its player request.
  const poTokens = new Map()

  let lastSent = ''
  const sendPlayerResponse = (pr) => {
    const d = pr?.videoDetails
    if (!d?.videoId) return
    const sd = pr.streamingData || {}
    const sig = d.videoId + '|' + (sd.expiresInSeconds || '') + '|' + (sd.adaptiveFormats?.length || 0) + '|' + (poTokens.get(d.videoId) ? 1 : 0)
    if (sig === lastSent) return
    lastSent = sig
    const thumbs = d.thumbnail?.thumbnails || []
    post('youtube', {
      videoId: d.videoId,
      title: d.title,
      duration: parseInt(d.lengthSeconds || '0', 10),
      thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : '',
      isLive: !!d.isLive,
      playability: pr.playabilityStatus?.status || '',
      hlsManifestUrl: sd.hlsManifestUrl || null,
      dashManifestUrl: sd.dashManifestUrl || null,
      formats: (sd.formats || []).map(pickFormat),
      adaptiveFormats: (sd.adaptiveFormats || []).map(pickFormat),
      playerUrl: playerUrl(),
      poToken: poTokens.get(d.videoId) || '',
      visitorData: cfg('VISITOR_DATA') || pr.responseContext?.visitorData || '',
    })
  }

  const readPoToken = (input, init) => {
    const body = init?.body ?? null
    const text = typeof body === 'string' ? Promise.resolve(body) : input instanceof Request ? input.clone().text() : Promise.resolve('')
    return text
      .then((t) => {
        const json = t ? JSON.parse(t) : null
        const token = json?.serviceIntegrityDimensions?.poToken
        if (token && json.videoId) poTokens.set(json.videoId, token)
      })
      .catch(() => {})
  }

  const origFetch = window.fetch
  window.fetch = function (input, init) {
    let token = null
    try {
      const url = typeof input === 'string' ? input : input?.url || String(input || '')
      // Read the request body before the original fetch consumes a Request object.
      if (url.includes('/youtubei/v1/player')) token = readPoToken(input, init)
    } catch {}
    const p = origFetch.apply(this, arguments)
    if (token) {
      Promise.all([p.then((res) => res.clone().json()), token])
        .then(([json]) => sendPlayerResponse(json))
        .catch(() => {})
    }
    return p
  }

  const fromPlayer = () => {
    try {
      const player = document.getElementById('movie_player')
      const pr = player?.getPlayerResponse?.() || window.ytInitialPlayerResponse
      if (pr) sendPlayerResponse(pr)
    } catch {}
  }
  document.addEventListener('yt-navigate-finish', () => setTimeout(fromPlayer, 500))
  document.addEventListener('yt-page-data-updated', () => setTimeout(fromPlayer, 500))
  window.addEventListener('load', () => setTimeout(fromPlayer, 800))
})()
