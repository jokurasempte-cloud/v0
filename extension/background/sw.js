import { getSettings, updateSettings, resetSettings, onSettingsChanged } from '../lib/settings.js'
import { pruneHistory } from '../lib/history.js'
import * as store from './store.js'
import * as detector from './detector.js'
import * as dl from './downloads.js'

const ICON_COLOR = { 16: '/icons/icon-16.png', 32: '/icons/icon-32.png', 48: '/icons/icon-48.png', 128: '/icons/icon-128.png' }
const ICON_GREY = { 16: '/icons/icon-grey-16.png', 32: '/icons/icon-grey-32.png', 48: '/icons/icon-grey-48.png', 128: '/icons/icon-grey-128.png' }

chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    detector.onHeadersReceived(details).catch((e) => console.debug('[media-hunter]', e))
  },
  { urls: ['http://*/*', 'https://*/*'], types: ['media', 'xmlhttprequest', 'other', 'object', 'main_frame'] },
  ['responseHeaders'],
)

chrome.webNavigation.onBeforeNavigate.addListener((d) => {
  if (d.frameId === 0) store.markNavigationStart(d.tabId, d.timeStamp)
})

chrome.webNavigation.onCommitted.addListener(async (d) => {
  if (d.frameId !== 0) return
  const t = await store.getTab(d.tabId)
  await store.resetTab(d.tabId, { keepAfter: t?.navStart || d.timeStamp, pageUrl: d.url })
})

chrome.webNavigation.onHistoryStateUpdated.addListener(async (d) => {
  if (d.frameId !== 0) return
  await store.setPageInfo(d.tabId, { pageUrl: d.url })
  await store.removeMedia(d.tabId, (m) => (m.source === 'dom' || m.source === 'youtube') && m.pageUrl && m.pageUrl !== d.url)
})

chrome.tabs.onRemoved.addListener((tabId) => store.deleteTab(tabId))
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.title || info.url) store.getTab(tabId).then((t) => t && store.setPageInfo(tabId, { pageTitle: tab.title, pageUrl: tab.url }))
  if (info.status === 'complete') updateBadge(tabId)
})

store.onTabChanged((tabId) => updateBadge(tabId))

async function updateBadge(tabId) {
  const t = await store.getTab(tabId)
  const count = t ? t.media.length : 0
  const drm = t?.media.some((m) => m.drm)
  try {
    await chrome.action.setBadgeText({ tabId, text: count ? String(count) : '' })
    await chrome.action.setBadgeBackgroundColor({ tabId, color: drm ? '#b45309' : '#0f766e' })
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' })
    await chrome.action.setIcon({ tabId, path: count ? ICON_COLOR : ICON_GREY })
  } catch {}
}

chrome.downloads.onChanged.addListener((delta) => {
  dl.onDownloadChanged(delta)
})

chrome.notifications.onClicked.addListener((id) => dl.onNotificationClicked(id))

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false
  if (msg.target === 'sw-from-offscreen') {
    dl.handleOffscreenMessage(msg)
    return false
  }
  if (msg.target === 'sw-from-content') {
    const tabId = sender.tab?.id
    if (tabId === undefined || tabId < 0) return false
    const frameUrl = sender.url || sender.tab?.url || ''
    if (msg.type === 'domMedia') detector.onDomMedia(tabId, frameUrl, msg.payload)
    else if (msg.type === 'playlistText') detector.onPlaylistText(tabId, frameUrl, msg.payload)
    else if (msg.type === 'youtube') detector.onYoutube(tabId, frameUrl, msg.payload)
    return false
  }
  if (msg.target !== 'sw') return false
  handleUiMessage(msg)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }))
  return true
})

async function handleUiMessage(msg) {
  switch (msg.type) {
    case 'getTabState': {
      const [tab, jobs, settings] = await Promise.all([store.getTab(msg.tabId), dl.listJobs(), getSettings()])
      return { tab, jobs, settings }
    }
    case 'download':
      return dl.startDownload(msg)
    case 'stopJob':
      return dl.stopJob(msg.id)
    case 'cancelJob':
      return dl.cancelJob(msg.id)
    case 'retryJob':
      return dl.retryJob(msg.id)
    case 'removeJob':
      return dl.removeJob(msg.id)
    case 'deleteFile':
      return dl.deleteFile(msg.id)
    case 'clearCompleted':
      return dl.clearCompleted()
    case 'copyText':
      return dl.copyText(msg.text)
    case 'forceDetect':
      return forceDetect(msg.tabId, msg.clearCache)
    case 'removeMedia':
      return store.removeMedia(msg.tabId, (m) => m.id === msg.mediaId)
    case 'resetSettings':
      await resetSettings()
      return true
    case 'setupMenus':
      return setupMenus()
    case 'applyPanelPosition':
      return applyPanelPosition()
    case 'reload':
      chrome.runtime.reload()
      return true
    default:
      throw new Error('Unknown message ' + msg.type)
  }
}

async function forceDetect(tabId, clearCache) {
  const tab = await chrome.tabs.get(tabId)
  if (clearCache && chrome.browsingData && tab.url && /^https?:/.test(tab.url)) {
    try {
      const origin = new URL(tab.url).origin
      await chrome.browsingData.remove({ origins: [origin] }, { cache: true, cacheStorage: true, serviceWorkers: true })
    } catch {}
  }
  await store.resetTab(tabId, { pageUrl: tab.url })
  await chrome.tabs.reload(tabId, { bypassCache: true })
  return true
}

async function applyPanelPosition() {
  const settings = await getSettings()
  const sidebar = settings.panelPosition === 'sidebar'
  await chrome.action.setPopup({ popup: sidebar ? '' : 'ui/panel.html' })
  if (chrome.sidePanel?.setPanelBehavior) await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: sidebar }).catch(() => {})
}

let menuChain = Promise.resolve()
function setupMenus() {
  menuChain = menuChain.then(buildMenus).catch(() => {})
  return menuChain
}

async function buildMenus() {
  const settings = await getSettings()
  await chrome.contextMenus.removeAll()
  if (!settings.showContextMenu) return
  const t = (k) => chrome.i18n.getMessage(k)
  const create = (props) => chrome.contextMenus.create(props, () => void chrome.runtime.lastError)
  create({ id: 'mh-root', title: t('appName'), contexts: ['page', 'frame', 'video', 'audio', 'link'] })
  create({ id: 'mh-download-element', parentId: 'mh-root', title: t('menu_download_this'), contexts: ['video', 'audio'] })
  create({ id: 'mh-download-link', parentId: 'mh-root', title: t('menu_download_link'), contexts: ['link'], targetUrlPatterns: ['*://*/*.mp4*', '*://*/*.webm*', '*://*/*.m3u8*', '*://*/*.mpd*', '*://*/*.mp3*', '*://*/*.m4a*', '*://*/*.mkv*', '*://*/*.mov*'] })
  create({ id: 'mh-download-best', parentId: 'mh-root', title: t('menu_download_best'), contexts: ['page', 'frame', 'video', 'audio'] })
  create({ id: 'mh-download-audio', parentId: 'mh-root', title: t('menu_download_audio'), contexts: ['page', 'frame', 'video', 'audio'] })
  create({ id: 'mh-copy-element', parentId: 'mh-root', title: t('menu_copy_media_url'), contexts: ['video', 'audio'] })
  create({ id: 'mh-sep', parentId: 'mh-root', type: 'separator', contexts: ['page', 'frame', 'video', 'audio'] })
  create({ id: 'mh-open-sidebar', parentId: 'mh-root', title: t('menu_open_sidebar'), contexts: ['page', 'frame', 'video', 'audio'] })
  create({ id: 'mh-history', parentId: 'mh-root', title: t('menu_history'), contexts: ['page', 'frame', 'video', 'audio'] })
  create({ id: 'mh-settings', parentId: 'mh-root', title: t('menu_settings'), contexts: ['page', 'frame', 'video', 'audio'] })
}

async function bestMedia(tabId, audio) {
  const t = await store.getTab(tabId)
  const list = (t?.media || []).filter((m) => !m.drm && !m.unsupported && (!audio || m.audioOnly || m.kind !== 'file'))
  if (!list.length) return null
  const score = (m) => (m.kind === 'hls' || m.kind === 'dash' || m.kind === 'youtube' ? 1e12 : 0) + (m.height || 0) * 1e6 + (m.size || 0) / 1e3
  return [...list].sort((a, b) => score(b) - score(a))[0]
}

async function addLinkMedia(tabId, url, pageUrl) {
  const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase()
  if (ext === 'm3u8') return detector.detectHls(tabId, url, { pageUrl, source: 'menu' })
  if (ext === 'mpd') return detector.detectDash(tabId, url, { pageUrl, source: 'menu' })
  await detector.onDomMedia(tabId, pageUrl, { items: [{ url, tag: ['mp3', 'm4a'].includes(ext) ? 'audio' : 'video' }] })
}

async function downloadUrl(tabId, url, pageUrl, action) {
  await addLinkMedia(tabId, url, pageUrl)
  const t = await store.getTab(tabId)
  const m = t?.media.find((x) => store.stripQuery(x.url) === store.stripQuery(url))
  if (m) await dl.startDownload({ tabId, mediaId: m.id, action })
}

async function runDefaultAction(tabId, forceAction) {
  const settings = await getSettings()
  const action = forceAction || settings.defaultAction
  const m = await bestMedia(tabId, action === 'audio')
  if (!m) {
    chrome.notifications.create('none:' + Date.now(), { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon-128.png'), title: chrome.i18n.getMessage('appName'), message: chrome.i18n.getMessage('no_media_found') })
    return
  }
  if (action === 'copyUrl') {
    await dl.copyText(m.url)
    return
  }
  await dl.startDownload({ tabId, mediaId: m.id, action })
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const tabId = tab?.id
  if (tabId === undefined) return
  const pageUrl = info.frameUrl || info.pageUrl || tab.url
  try {
    switch (info.menuItemId) {
      case 'mh-download-element':
        if (info.srcUrl && /^https?:/.test(info.srcUrl)) await downloadUrl(tabId, info.srcUrl, pageUrl, 'download')
        else await runDefaultAction(tabId, 'download')
        break
      case 'mh-download-link':
        await downloadUrl(tabId, info.linkUrl, pageUrl, 'download')
        break
      case 'mh-download-best':
        await runDefaultAction(tabId, 'download')
        break
      case 'mh-download-audio':
        await runDefaultAction(tabId, 'audio')
        break
      case 'mh-copy-element':
        if (info.srcUrl) await dl.copyText(info.srcUrl)
        break
      case 'mh-open-sidebar':
        await chrome.sidePanel.open({ tabId })
        break
      case 'mh-history':
        chrome.tabs.create({ url: chrome.runtime.getURL('ui/history.html') })
        break
      case 'mh-settings':
        chrome.runtime.openOptionsPage()
        break
    }
  } catch (e) {
    console.warn('[media-hunter] menu action failed', e)
  }
})

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'default-action') return
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
  if (t?.id !== undefined) runDefaultAction(t.id).catch(() => {})
})

let lastUiKey = ''
onSettingsChanged((s) => {
  const key = `${s.showContextMenu}|${s.panelPosition}`
  if (key === lastUiKey) return
  lastUiKey = key
  setupMenus()
  applyPanelPosition()
})

async function init() {
  await store.ensureLoaded()
  await applyPanelPosition()
  await setupMenus()
  const settings = await getSettings()
  if (settings.historyEnabled) await pruneHistory(settings.historyDays)
  await dl.reconcileJobs()
}

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await updateSettings({})
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/welcome.html') })
  }
  init()
})

chrome.runtime.onStartup.addListener(() => init())

init()
