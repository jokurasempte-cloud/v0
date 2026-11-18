// Per-tab detected media, persisted in storage.session so it survives service worker restarts.
const tabs = new Map()
const saveTimers = new Map()
const listeners = new Set()
let loading = null

function key(tabId) {
  return `tab:${tabId}`
}

function emptyTab(tabId) {
  return { tabId, pageUrl: '', pageTitle: '', thumbnail: '', media: [], childUrls: [], navStart: 0 }
}

export function ensureLoaded() {
  if (!loading) {
    loading = chrome.storage.session.get(null).then((all) => {
      for (const [k, v] of Object.entries(all)) {
        if (k.startsWith('tab:') && v && !tabs.has(v.tabId)) tabs.set(v.tabId, v)
      }
    })
  }
  return loading
}

function scheduleSave(tabId) {
  clearTimeout(saveTimers.get(tabId))
  saveTimers.set(
    tabId,
    setTimeout(() => {
      saveTimers.delete(tabId)
      const t = tabs.get(tabId)
      if (t) chrome.storage.session.set({ [key(tabId)]: t }).catch(() => {})
      else chrome.storage.session.remove(key(tabId)).catch(() => {})
    }, 60),
  )
  for (const cb of listeners) cb(tabId, tabs.get(tabId) || null)
}

export function onTabChanged(cb) {
  listeners.add(cb)
}

export async function getTab(tabId) {
  await ensureLoaded()
  return tabs.get(tabId) || null
}

export async function getOrCreateTab(tabId) {
  await ensureLoaded()
  let t = tabs.get(tabId)
  if (!t) {
    t = emptyTab(tabId)
    tabs.set(tabId, t)
  }
  return t
}

export async function setPageInfo(tabId, info) {
  const t = await getOrCreateTab(tabId)
  let changed = false
  for (const k of ['pageUrl', 'pageTitle', 'thumbnail']) {
    if (info[k] && info[k] !== t[k]) {
      t[k] = info[k]
      changed = true
    }
  }
  if (changed) {
    for (const m of t.media) {
      if (!m.pageTitle && t.pageTitle) m.pageTitle = t.pageTitle
      if (!m.thumbnail && t.thumbnail) m.thumbnail = t.thumbnail
    }
    scheduleSave(tabId)
  }
}

export async function addChildUrls(tabId, urls) {
  const t = await getOrCreateTab(tabId)
  const set = new Set(t.childUrls)
  for (const u of urls) set.add(stripQuery(u))
  t.childUrls = [...set].slice(-500)
  t.media = t.media.filter((m) => !(m.kind === 'hls' && m.hlsType === 'media' && set.has(stripQuery(m.url))))
  scheduleSave(tabId)
}

export function stripQuery(u) {
  return String(u).split('#')[0].split('?')[0]
}

export async function isChildUrl(tabId, url) {
  const t = await getTab(tabId)
  return !!t && t.childUrls.includes(stripQuery(url))
}

export async function upsertMedia(tabId, media) {
  const t = await getOrCreateTab(tabId)
  const idx = t.media.findIndex((m) => m.key === media.key)
  if (idx >= 0) {
    const prev = t.media[idx]
    t.media[idx] = { ...prev, ...dropEmpty(media), id: prev.id, detectedAt: prev.detectedAt }
  } else {
    if (!media.pageTitle) media.pageTitle = t.pageTitle
    if (!media.thumbnail) media.thumbnail = t.thumbnail
    if (!media.pageUrl) media.pageUrl = t.pageUrl
    t.media.push(media)
    if (t.media.length > 200) t.media.splice(0, t.media.length - 200)
  }
  scheduleSave(tabId)
  return t.media.find((m) => m.key === media.key)
}

function dropEmpty(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue
    out[k] = v
  }
  return out
}

export async function findMedia(tabId, mediaId) {
  const t = await getTab(tabId)
  return t?.media.find((m) => m.id === mediaId) || null
}

export async function removeMedia(tabId, predicate) {
  const t = await getTab(tabId)
  if (!t) return
  const before = t.media.length
  t.media = t.media.filter((m) => !predicate(m))
  if (t.media.length !== before) scheduleSave(tabId)
}

export async function markNavigationStart(tabId, time) {
  const t = await getOrCreateTab(tabId)
  t.navStart = time
}

export async function resetTab(tabId, { keepAfter = 0, pageUrl = '' } = {}) {
  await ensureLoaded()
  const t = tabs.get(tabId)
  if (!t) return
  t.media = keepAfter ? t.media.filter((m) => m.detectedAt >= keepAfter) : []
  t.childUrls = []
  t.pageTitle = ''
  t.thumbnail = ''
  t.pageUrl = pageUrl
  scheduleSave(tabId)
}

export async function deleteTab(tabId) {
  await ensureLoaded()
  tabs.delete(tabId)
  scheduleSave(tabId)
}
