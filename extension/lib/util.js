export const VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'flv', 'avi', 'wmv', 'ogv', '3gp', 'mpeg', 'mpg']
export const AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba']
export const SEGMENT_EXTS = ['ts', 'm4s', 'cmfv', 'cmfa', 'mp2t', 'm4f', 'm4v-seg']

export function uid(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

export function resolveUrl(url, base) {
  try {
    return new URL(url, base).href
  } catch {
    return url
  }
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function domainMatches(host, pattern) {
  if (!host || !pattern) return false
  const p = pattern.trim().toLowerCase().replace(/^\*\./, '').replace(/^www\./, '')
  const h = host.toLowerCase()
  return h === p || h.endsWith('.' + p)
}

export function extFromUrl(url) {
  try {
    const path = new URL(url).pathname
    const m = /\.([a-z0-9]{2,5})$/i.exec(path)
    return m ? m[1].toLowerCase() : ''
  } catch {
    return ''
  }
}

export function fileNameFromUrl(url) {
  try {
    const path = decodeURIComponent(new URL(url).pathname)
    const last = path.split('/').filter(Boolean).pop() || ''
    return last.replace(/\.[a-z0-9]{2,5}$/i, '')
  } catch {
    return ''
  }
}

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g

export function sanitizeFilename(name, maxLength = 150) {
  let out = String(name ?? '')
    .replace(ILLEGAL, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(out)) out = '_' + out
  if (out.length > maxLength) out = out.slice(0, maxLength).trim()
  return out || 'video'
}

export function sanitizeSubdir(dir) {
  if (!dir) return ''
  return String(dir)
    .split(/[\\/]+/)
    .map((p) => p.replace(ILLEGAL, ' ').trim().replace(/^\.+$/, ''))
    .filter(Boolean)
    .join('/')
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const s = Math.round(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const pad = (n) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`
}

export function qualityLabel(height, width) {
  if (!height && !width) return ''
  const h = Math.min(height || Infinity, width || Infinity)
  const ref = h === Infinity ? height : h
  if (ref >= 2160) return '4K'
  if (ref >= 1440) return '1440p'
  return `${ref}p`
}

export function concatBytes(chunks) {
  let total = 0
  for (const c of chunks) total += c.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c instanceof Uint8Array ? c : new Uint8Array(c), offset)
    offset += c.byteLength
  }
  return out
}

export function parseIsoDuration(value) {
  if (!value) return 0
  const m = /^P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(
    value.trim(),
  )
  if (!m) return 0
  const [, y, mo, d, h, mi, s] = m.map((x) => (x ? parseFloat(x) : 0))
  return y * 31536000 + mo * 2592000 + d * 86400 + h * 3600 + mi * 60 + s
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

export function throttle(fn, ms) {
  let last = 0
  let timer = null
  let pendingArgs = null
  return (...args) => {
    const now = Date.now()
    pendingArgs = args
    if (now - last >= ms) {
      last = now
      fn(...args)
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null
        last = Date.now()
        fn(...pendingArgs)
      }, ms - (now - last))
    }
  }
}
