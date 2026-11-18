// Requests made by the extension itself (tabId -1) get the page's Referer/Origin,
// so CDNs that check hotlinking still serve the media to our downloader.
const MAX_RULES = 250
const known = new Map()

function ruleIdFor(host) {
  let h = 0
  for (let i = 0; i < host.length; i++) h = (Math.imul(31, h) + host.charCodeAt(i)) | 0
  return (Math.abs(h) % 2000000000) + 1
}

export async function ensureRefererRule(mediaUrl, pageUrl) {
  if (!pageUrl || !/^https?:/.test(pageUrl)) return
  let host
  let origin
  try {
    host = new URL(mediaUrl).hostname
    origin = new URL(pageUrl).origin
  } catch {
    return
  }
  if (known.get(host) === pageUrl) return
  known.set(host, pageUrl)
  const id = ruleIdFor(host)
  const rule = {
    id,
    priority: 1,
    action: {
      type: 'modifyHeaders',
      requestHeaders: [
        { header: 'Referer', operation: 'set', value: pageUrl },
        { header: 'Origin', operation: 'set', value: origin },
      ],
    },
    condition: {
      requestDomains: [host],
      tabIds: [chrome.tabs.TAB_ID_NONE],
      resourceTypes: ['xmlhttprequest', 'media', 'other'],
    },
  }
  try {
    const existing = await chrome.declarativeNetRequest.getSessionRules()
    const remove = [id]
    if (existing.length >= MAX_RULES) remove.push(...existing.slice(0, 50).map((r) => r.id))
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: remove, addRules: [rule] })
  } catch (e) {
    console.warn('[media-hunter] referer rule failed', e)
  }
}

export async function fetchText(url, { timeout = 15000 } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeout)
  try {
    const res = await fetch(url, { credentials: 'include', signal: ctl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const len = parseInt(res.headers.get('content-length') || '0', 10)
    if (len > 8 * 1024 * 1024) throw new Error('Manifest too large')
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}
