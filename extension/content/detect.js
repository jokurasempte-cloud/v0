// Isolated-world content script: scans <video>/<audio> elements, relays MAIN-world hook messages.
;(() => {
  if (window.__mediaHunterDetect) return
  window.__mediaHunterDetect = true

  const send = (type, payload) => {
    try {
      chrome.runtime.sendMessage({ target: 'sw-from-content', type, payload }).catch(() => {})
    } catch {}
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.__mediaHunter !== true) return
    const { type, payload } = e.data
    if (type === 'playlistText' && typeof payload?.text === 'string' && payload.text.length < 5_000_000) send('playlistText', payload)
    else if (type === 'youtube' && payload?.videoId) send('youtube', payload)
  })

  const abs = (u) => {
    try {
      return new URL(u, location.href).href
    } catch {
      return ''
    }
  }

  const meta = (sel) => document.querySelector(sel)?.getAttribute('content') || ''

  function collect() {
    const items = []
    const tracks = []
    for (const el of document.querySelectorAll('video, audio')) {
      const sources = new Set()
      if (el.currentSrc) sources.add(el.currentSrc)
      if (el.getAttribute('src')) sources.add(abs(el.getAttribute('src')))
      for (const s of el.querySelectorAll('source[src]')) sources.add(abs(s.getAttribute('src')))
      const poster = el.tagName === 'VIDEO' && el.poster ? abs(el.poster) : ''
      for (const url of sources) {
        if (!url || !/^https?:/.test(url)) continue
        items.push({
          url,
          tag: el.tagName.toLowerCase(),
          poster,
          duration: Number.isFinite(el.duration) ? el.duration : 0,
          width: el.videoWidth || 0,
          height: el.videoHeight || 0,
          title: el.getAttribute('title') || el.getAttribute('aria-label') || '',
        })
        for (const t of el.querySelectorAll('track[src]')) {
          const kind = (t.getAttribute('kind') || 'subtitles').toLowerCase()
          if (kind !== 'subtitles' && kind !== 'captions') continue
          tracks.push({ url: abs(t.getAttribute('src')), lang: t.getAttribute('srclang') || '', label: t.getAttribute('label') || '', mediaUrl: url })
        }
      }
    }
    for (const a of document.querySelectorAll('a[href]')) {
      if (items.length > 60) break
      const href = abs(a.getAttribute('href'))
      if (/^https?:.*\.(mp4|webm|mkv|mov|m4v|mp3|m4a|m3u8|mpd)(\?|#|$)/i.test(href)) {
        items.push({ url: href, tag: /\.(mp3|m4a)(\?|#|$)/i.test(href) ? 'audio' : 'video', poster: '', duration: 0, width: 0, height: 0, title: (a.textContent || '').trim().slice(0, 120), fromLink: true })
      }
    }
    return {
      items: items.filter((i) => !i.fromLink).concat(items.filter((i) => i.fromLink).slice(0, 20)),
      tracks,
      page: {
        isTop: window === window.top,
        pageUrl: location.href,
        pageTitle: meta('meta[property="og:title"]') || document.title,
        thumbnail: abs(meta('meta[property="og:image"]') || meta('meta[name="twitter:image"]')) || '',
      },
    }
  }

  let lastSig = ''
  let timer = null
  function report() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const data = collect()
      const sig = JSON.stringify([data.items.map((i) => i.url + i.duration + i.height), data.tracks.length, data.page.pageTitle, data.page.thumbnail])
      if (sig === lastSig) return
      lastSig = sig
      if (data.items.length || data.page.isTop) send('domMedia', data)
    }, 800)
  }

  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n.nodeType === 1 && (n.matches?.('video, audio, source, track') || n.querySelector?.('video, audio'))) {
          report()
          return
        }
      }
      if (m.type === 'attributes') {
        report()
        return
      }
    }
  })

  const startObserving = () => {
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
    report()
  }
  if (document.documentElement) startObserving()
  else document.addEventListener('DOMContentLoaded', startObserving, { once: true })

  for (const ev of ['loadedmetadata', 'play', 'durationchange']) document.addEventListener(ev, report, true)
  window.addEventListener('load', report)
})()
