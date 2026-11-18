import { getSettings } from '../lib/settings.js'

export function t(key, subs) {
  return chrome.i18n.getMessage(key, subs) || key
}

export function applyI18n(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n)
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle)
    if (!el.getAttribute('aria-label')) el.setAttribute('aria-label', el.title)
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder)
  document.documentElement.lang = chrome.i18n.getUILanguage().split('-')[0]
}

export function applyAppearance(settings) {
  const root = document.documentElement
  root.dataset.theme = settings.theme || 'system'
  root.dataset.font = settings.fontSize || 'default'
  root.dataset.size = settings.popupSize || 'medium'
}

export async function initPage() {
  const settings = await getSettings()
  applyAppearance(settings)
  applyI18n()
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings?.newValue) applyAppearance(changes.settings.newValue)
  })
  return settings
}

export async function sendSw(type, payload = {}) {
  const res = await chrome.runtime.sendMessage({ target: 'sw', type, ...payload })
  if (!res) throw new Error('No response')
  if (!res.ok) throw new Error(res.error)
  return res.result
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') node.className = v
    else if (k === 'text') node.textContent = v
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k === 'dataset') Object.assign(node.dataset, v)
    else node.setAttribute(k, v === true ? '' : v)
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c)
  return node
}

const ICONS = {
  download: 'M12 3v12m0 0-5-5m5 5 5-5M4 21h16',
  chevron: 'm6 9 6 6 6-6',
  more: 'M12 6h.01M12 12h.01M12 18h.01',
  stop: 'M7 7h10v10H7z',
  x: 'M6 6l12 12M18 6 6 18',
  retry: 'M4 4v6h6M20 20v-6h-6M5 15a7 7 0 0 0 12 3M19 9a7 7 0 0 0-12-3',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  play: 'M7 5v14l12-7z',
  tab: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  sidebar: 'M4 4h16v16H4zM15 4v16',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  info: 'M12 16v-4M12 8h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
}

export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', ICONS[name] || '')
  svg.append(path)
  return svg
}

export function formatDate(ts) {
  return new Date(ts).toLocaleString(chrome.i18n.getUILanguage(), { dateStyle: 'medium', timeStyle: 'short' })
}

// Must be called directly from a click handler: permissions.request needs the user gesture,
// and it resolves to true without prompting when the permission is already granted.
export async function ensurePermission(permission) {
  try {
    return await chrome.permissions.request({ permissions: [permission] })
  } catch {
    return false
  }
}

export async function openDownloadedFile(downloadId) {
  if (!(await ensurePermission('downloads.open'))) return false
  try {
    chrome.downloads.open(downloadId)
    return true
  } catch {
    return false
  }
}
