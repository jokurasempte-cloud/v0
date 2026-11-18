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
    mimeType: f.mimeType || '',
    bitrate: f.bitrate || 0,
    width: f.width || 0,
    height: f.height || 0,
    qualityLabel: f.qualityLabel || '',
    contentLength: f.contentLength || '0',
    audioTrack: f.audioTrack ? { id: f.audioTrack.id, displayName: f.audioTrack.displayName, audioIsDefault: f.audioTrack.audioIsDefault } : null,
  })

  let lastSent = ''
  const sendPlayerResponse = (pr) => {
    const d = pr?.videoDetails
    if (!d?.videoId) return
    const sd = pr.streamingData || {}
    const sig = d.videoId + '|' + (sd.expiresInSeconds || '') + '|' + (sd.adaptiveFormats?.length || 0)
    if (sig === lastSent) return
    lastSent = sig
    const thumbs = d.thumbnail?.thumbnails || []
    post('youtube', {
      videoId: d.videoId,
      title: d.title,
      duration: parseInt(d.lengthSeconds || '0', 10),
      thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : '',
      isLive: !!d.isLive,
      hlsManifestUrl: sd.hlsManifestUrl || null,
      formats: (sd.formats || []).map(pickFormat),
      adaptiveFormats: (sd.adaptiveFormats || []).map(pickFormat),
    })
  }

  const origFetch = window.fetch
  window.fetch = function (input) {
    const p = origFetch.apply(this, arguments)
    try {
      const url = typeof input === 'string' ? input : input?.url || ''
      if (url.includes('/youtubei/v1/player')) {
        p.then((res) => res.clone().json())
          .then((json) => sendPlayerResponse(json))
          .catch(() => {})
      }
    } catch {}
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
