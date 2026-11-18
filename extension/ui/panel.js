import { updateSettings } from '../lib/settings.js'
import { formatBytes, formatDuration, hostOf, domainMatches, fileNameFromUrl } from '../lib/util.js'
import { t, initPage, applyAppearance, sendSw, el, icon, ensurePermission, openDownloadedFile } from './i18n.js'

const params = new URLSearchParams(location.search)
const isSidebar = params.has('sidebar')
const pinnedTabId = Number(params.get('tabId')) || null
const state = { tabId: null, windowId: null, tabUrl: '', tab: null, jobs: [], settings: null, fileProgress: new Map() }
const selections = new Map()
const $ = (id) => document.getElementById(id)

const ACTIONS = {
  download: 'action_download',
  downloadAs: 'action_download_as',
  audio: 'action_audio',
  copyUrl: 'action_copy_url',
}

const ERRORS = ['drm', 'unsupported', 'noaudio', 'interrupted', 'cancelled', 'youtube_blocked', 'youtube_decipher', 'resolving']

function unsupportedText(m) {
  if (m.drm) return t('err_drm')
  const reason = m.unsupportedReason
  return t(reason && reason !== 'none' && ERRORS.includes(reason) ? 'err_' + reason : 'err_unsupported')
}

function errorText(code) {
  const key = String(code || '')
  if (ERRORS.includes(key)) return t('err_' + key)
  return key || t('err_generic')
}

async function activeTab() {
  if (pinnedTabId) return chrome.tabs.get(pinnedTabId).catch(() => null)
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

async function load() {
  const tab = await activeTab()
  if (!tab) return
  Object.assign(state, { tabId: tab.id, windowId: tab.windowId, tabUrl: tab.url || '' })
  const res = await sendSw('getTabState', { tabId: tab.id })
  Object.assign(state, { tab: res.tab, jobs: res.jobs || [], settings: res.settings })
  render()
}

function render() {
  const s = state.settings
  if (!s) return
  applyAppearance(s)
  $('tos').classList.toggle('hidden', !!s.tosAccepted)
  $('content').classList.toggle('hidden', !s.tosAccepted)
  $('history-ask').classList.toggle('hidden', s.historyEnabled !== null)
  renderMedia()
  renderJobs()
}

function sortMedia(list, order) {
  const arr = [...list]
  if (order === 'newest') return arr.sort((a, b) => (b.detectedAt || 0) - (a.detectedAt || 0))
  if (order === 'oldest') return arr.sort((a, b) => (a.detectedAt || 0) - (b.detectedAt || 0))
  const rank = (m) => (m.drm || m.unsupported ? 0 : 2) + (m.kind === 'file' ? 0 : m.kind === 'youtube' ? 1.5 : 1)
  return arr.sort((a, b) => rank(b) - rank(a) || (b.height || 0) - (a.height || 0) || (b.size || 0) - (a.size || 0))
}

function mediaTitle(m) {
  return m.title || m.pageTitle || fileNameFromUrl(m.url) || m.url
}

function kindLabel(m) {
  if (m.kind === 'hls') return 'HLS'
  if (m.kind === 'dash') return 'DASH'
  if (m.kind === 'youtube') return 'FMT'
  return (m.ext || 'file').toUpperCase()
}

function renderThumb(m) {
  const mode = state.settings.previewMode
  if (mode === 'none') return null
  const box = el('div', { class: 'thumb' })
  if (mode === 'video' && m.kind === 'file' && !m.audioOnly) {
    const v = el('video', { muted: true, preload: 'metadata', src: m.url + '#t=1', poster: m.thumbnail || undefined, playsinline: true })
    v.muted = true
    box.addEventListener('mouseenter', () => v.play().catch(() => {}))
    box.addEventListener('mouseleave', () => v.pause())
    box.append(v)
  } else if (m.thumbnail) {
    const img = el('img', { src: m.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
    img.addEventListener('error', () => img.replaceWith(icon(m.audioOnly ? 'play' : 'download')))
    box.append(img)
  } else {
    box.append(icon(m.audioOnly ? 'play' : 'download'))
  }
  return box
}

let lastMediaSignature = ''
function renderMedia() {
  const s = state.settings
  const signature = JSON.stringify([state.tabId, state.tabUrl, state.tab?.media, s.sortOrder, s.previewMode, s.defaultAction, s.audioOnlySites])
  if (signature === lastMediaSignature) return
  lastMediaSignature = signature
  const list = $('media-list')
  list.replaceChildren()
  const http = /^https?:/.test(state.tabUrl)
  const media = sortMedia(state.tab?.media || [], state.settings.sortOrder)
  $('media-count').textContent = String(media.length)
  $('media-empty').classList.toggle('hidden', !http || media.length > 0)
  $('media-unavailable').classList.toggle('hidden', http)
  $('novideo').classList.toggle('hidden', !http)
  for (const m of media) list.append(renderMediaItem(m))
}

function renderMediaItem(m) {
  const sel = selections.get(m.id) || {}
  const variants = m.variants || []
  const video = variants.filter((v) => !v.audioOnly)
  const chosen = variants.find((v) => v.id === sel.variantId)
  const size = chosen?.size || m.size
  const meta = el(
    'div',
    { class: 'meta' },
    el('span', { class: 'badge', text: kindLabel(m) }),
    m.live && el('span', { class: 'badge live', text: t('badge_live') }),
    m.drm && el('span', { class: 'badge warn', text: t('badge_drm') }),
    m.unsupported && el('span', { class: 'badge warn', text: t('badge_unsupported') }),
    m.resolving && el('span', { class: 'badge', text: t('badge_resolving') }),
    m.audioOnly && el('span', { class: 'badge', text: t('badge_audio') }),
    m.height ? el('span', { text: `${m.height}p` }) : null,
    m.duration && !m.live ? el('span', { text: formatDuration(m.duration) }) : null,
    size ? el('span', { text: (m.kind === 'file' ? '' : '~') + formatBytes(size) }) : null,
    el('span', { class: 'ellipsis', text: hostOf(m.pageUrl || m.url) }),
  )

  const controls = el('div', { class: 'controls' })
  if (m.resolving) {
    controls.append(el('span', { class: 'small muted', role: 'status', text: t('ui_resolving') }))
  } else if (m.drm || m.unsupported) {
    controls.append(el('span', { class: 'small muted', text: unsupportedText(m) }))
  } else {
    if (video.length > 1 || (variants.length > 1 && !video.length)) {
      const select = el('select', { 'aria-label': t('ui_quality') }, el('option', { value: '', text: t('ui_quality_auto') }))
      for (const v of variants) select.append(el('option', { value: v.id, text: v.label + (v.size ? ` (${formatBytes(v.size)})` : ''), selected: v.id === sel.variantId }))
      select.addEventListener('change', () => selections.set(m.id, { ...selections.get(m.id), variantId: select.value || undefined }))
      controls.append(select)
    }
    if ((m.audioTracks || []).length > 1) {
      const select = el('select', { 'aria-label': t('ui_audio_track') }, el('option', { value: '', text: t('ui_audio_auto') }))
      for (const a of m.audioTracks) select.append(el('option', { value: a.id, text: [a.name, a.lang].filter(Boolean).join(' · '), selected: a.id === sel.audioTrackId }))
      select.addEventListener('change', () => selections.set(m.id, { ...selections.get(m.id), audioTrackId: select.value || undefined }))
      controls.append(select)
    }
    const action = state.settings.defaultAction
    const main = el('button', { class: 'primary', onclick: () => runAction(m, action) }, icon(action === 'copyUrl' ? 'copy' : 'download'), t(ACTIONS[action] || ACTIONS.download))
    const more = el('button', { class: 'primary', 'aria-haspopup': 'menu', 'aria-label': t('ui_more_actions'), title: t('ui_more_actions') }, icon('chevron'))
    more.addEventListener('click', (e) => {
      e.stopPropagation()
      openMenu(more, menuItems(m))
    })
    controls.append(el('div', { class: 'split' }, main, more))
  }
  if (m.drm || m.unsupported) {
    const more = el('button', { class: 'ghost icon', 'aria-haspopup': 'menu', 'aria-label': t('ui_more_actions'), title: t('ui_more_actions') }, icon('more'))
    more.addEventListener('click', (e) => {
      e.stopPropagation()
      openMenu(more, [
        { label: t('action_copy_url'), run: () => runAction(m, 'copyUrl') },
        { label: t('action_details'), run: () => openDetails(m) },
        { label: t('action_remove'), run: () => sendSw('removeMedia', { tabId: state.tabId, mediaId: m.id }) },
      ])
    })
    controls.append(el('div', { class: 'split' }, more))
  }

  return el('li', { class: 'item' }, renderThumb(m), el('div', { class: 'info' }, el('div', { class: 'title ellipsis', title: mediaTitle(m), text: mediaTitle(m) }), meta, controls))
}

function menuItems(m) {
  const host = hostOf(m.pageUrl || m.url)
  const audioSite = state.settings.audioOnlySites.some((d) => domainMatches(host, d))
  const current = state.settings.defaultAction
  const items = [
    { label: t('action_download'), run: () => runAction(m, 'download') },
    { label: t('action_download_as'), run: () => runAction(m, 'downloadAs') },
    { label: t('action_audio'), run: () => runAction(m, 'audio'), hidden: m.kind === 'file' && !m.audioOnly },
    { label: t('action_copy_url'), run: () => runAction(m, 'copyUrl') },
    { label: t('action_details'), run: () => openDetails(m) },
    'sep',
  ]
  for (const [action, key] of Object.entries(ACTIONS)) {
    if (action === current) continue
    items.push({ label: t('action_always', [t(key)]), run: () => saveSettings({ defaultAction: action }) })
  }
  if (host) {
    items.push({
      label: t(audioSite ? 'action_audio_site_off' : 'action_audio_site_on', [host]),
      run: () => {
        const list = state.settings.audioOnlySites.filter((d) => !domainMatches(host, d))
        return saveSettings({ audioOnlySites: audioSite ? list : [...list, host] })
      },
    })
  }
  items.push('sep', { label: t('action_remove'), run: () => sendSw('removeMedia', { tabId: state.tabId, mediaId: m.id }) })
  return items.filter((i) => i === 'sep' || !i.hidden)
}

async function saveSettings(patch) {
  state.settings = await updateSettings(patch)
  render()
}

let openMenuEl = null
function closeMenu() {
  openMenuEl?.remove()
  openMenuEl = null
}

function openMenu(anchor, items) {
  closeMenu()
  const menu = el('div', { class: 'menu', role: 'menu' })
  for (const item of items) {
    if (item === 'sep') {
      menu.append(el('hr'))
      continue
    }
    menu.append(
      el('button', {
        role: 'menuitem',
        text: item.label,
        onclick: async () => {
          closeMenu()
          try {
            await item.run()
          } catch (e) {
            flash(errorText(e.message))
          }
        },
      }),
    )
  }
  document.body.append(menu)
  const r = anchor.getBoundingClientRect()
  const width = menu.offsetWidth
  menu.style.left = Math.max(4, Math.min(r.right - width, document.documentElement.clientWidth - width - 4)) + 'px'
  menu.style.top = r.bottom + window.scrollY + 4 + 'px'
  openMenuEl = menu
  menu.querySelector('button')?.focus()
  menu.addEventListener('keydown', (e) => {
    const buttons = [...menu.querySelectorAll('button')]
    const i = buttons.indexOf(document.activeElement)
    if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length].focus()
    else if (e.key === 'ArrowUp') buttons[(i - 1 + buttons.length) % buttons.length].focus()
    else if (e.key === 'Escape') {
      closeMenu()
      anchor.focus()
    } else return
    e.preventDefault()
  })
}

document.addEventListener('click', (e) => {
  if (openMenuEl && !openMenuEl.contains(e.target)) closeMenu()
})

function flash(text) {
  const n = el('div', { class: 'notice danger small', role: 'alert', text })
  $('main').prepend(n)
  setTimeout(() => n.remove(), 4000)
}

async function runAction(m, action) {
  try {
    if (action === 'copyUrl') {
      await navigator.clipboard.writeText(m.url).catch(() => sendSw('copyText', { text: m.url }))
      return
    }
    const sel = selections.get(m.id) || {}
    await sendSw('download', { tabId: state.tabId, mediaId: m.id, variantId: sel.variantId, audioTrackId: sel.audioTrackId, action })
  } catch (e) {
    flash(errorText(e.message))
  }
}

function openDetails(m) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`ui/details.html?tab=${state.tabId}&media=${encodeURIComponent(m.id)}`) })
}

function jobProgress(j) {
  if (j.plan?.type === 'file') {
    const p = state.fileProgress.get(j.mainDownloadId)
    if (p) return { progress: p.total ? p.received / p.total : 0, bytes: p.received, total: p.total }
    return { progress: 0, bytes: 0 }
  }
  return { progress: j.progress || 0, bytes: j.bytes || 0 }
}

function renderJobs() {
  const active = state.jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  const done = state.settings.showCompleteInPanel ? state.jobs.filter((j) => !active.includes(j)) : []
  $('jobs-section').classList.toggle('hidden', !active.length)
  $('done-section').classList.toggle('hidden', !done.length)
  $('jobs-list').replaceChildren(...active.map(renderActiveJob))
  $('done-list').replaceChildren(...done.map(renderDoneJob))
}

function jobButton(name, label, run, cls = '') {
  return el('button', { class: `ghost icon ${cls}`, title: label, 'aria-label': label, onclick: run }, icon(name))
}

function renderActiveJob(j) {
  const { progress, bytes, total } = jobProgress(j)
  const live = j.live && j.plan?.type !== 'file'
  const status = el('div', { class: 'status-line' })
  if (j.status === 'queued') status.append(el('span', { text: t('job_queued') }))
  else if (live) status.append(el('span', { text: t('job_recording', [formatDuration(j.recorded || 0)]) }), el('span', { text: formatBytes(bytes) }))
  else {
    status.append(el('span', { text: `${Math.round(progress * 100)}%` }))
    if (bytes) status.append(el('span', { text: formatBytes(bytes) + (total ? ` / ${formatBytes(total)}` : '') }))
    if (j.speed) status.append(el('span', { text: `${formatBytes(j.speed)}/s` }))
    if (j.total) status.append(el('span', { text: t('job_segments', [String(j.done || 0), String(j.total)]) }))
  }
  const bar = el('div', { class: 'progress' + (live || (j.status === 'running' && !progress) ? ' indeterminate' : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(progress * 100)) }, el('div'))
  if (!live) bar.firstChild.style.width = `${Math.round(progress * 100)}%`
  const actions = el('div', { class: 'job-actions' })
  if (j.status === 'running' && j.plan?.type !== 'file') actions.append(jobButton('stop', t(live ? 'job_stop_save' : 'job_stop_partial'), () => sendSw('stopJob', { id: j.id })))
  actions.append(jobButton('x', t('job_cancel'), () => sendSw('cancelJob', { id: j.id }), 'danger'))
  return el(
    'li',
    { class: 'item col' },
    el('div', { class: 'row' }, el('div', { class: 'title ellipsis grow', title: j.filename, text: j.title }), j.quality ? el('span', { class: 'badge', text: j.quality }) : null, actions),
    bar,
    status,
  )
}

function renderDoneJob(j) {
  const status = el('div', { class: 'status-line' + (j.status === 'error' ? ' error' : '') })
  if (j.status === 'done') {
    status.append(el('span', { class: 'ellipsis', text: (j.savedPath || j.filename).split(/[\\/]/).pop() }))
    if (j.size) status.append(el('span', { text: formatBytes(j.size) }))
    if (j.partial) status.append(el('span', { class: 'badge warn', text: t('badge_partial') }))
  } else if (j.status === 'cancelled') status.append(el('span', { text: t('err_cancelled') }))
  else status.append(el('span', { text: errorText(j.error) }))

  const actions = el('div', { class: 'job-actions' })
  if (j.status === 'done' && j.mainDownloadId) {
    actions.append(
      jobButton('play', t('job_open'), async () => {
        if (!(await openDownloadedFile(j.mainDownloadId))) flash(t('err_open_failed'))
      }),
      jobButton('folder', t('job_show_folder'), () => chrome.downloads.show(j.mainDownloadId)),
    )
  }
  actions.append(jobButton('tab', t('job_source_tab'), () => openSource(j)))
  if (j.status !== 'done') actions.append(jobButton('retry', t('job_retry'), () => sendSw('retryJob', { id: j.id })))
  if (j.status === 'done') actions.append(jobButton('trash', t('job_delete_file'), () => confirm(t('job_delete_confirm')) && sendSw('deleteFile', { id: j.id }), 'danger'))
  actions.append(jobButton('x', t('job_remove'), () => sendSw('removeJob', { id: j.id })))
  return el('li', { class: 'item col' }, el('div', { class: 'row' }, el('div', { class: 'title ellipsis grow', title: j.title, text: j.title }), j.quality ? el('span', { class: 'badge', text: j.quality }) : null), el('div', { class: 'row' }, status, actions))
}

async function openSource(j) {
  try {
    const tab = await chrome.tabs.get(j.tabId)
    if (!j.pageUrl || tab.url === j.pageUrl) {
      await chrome.tabs.update(tab.id, { active: true })
      await chrome.windows.update(tab.windowId, { focused: true })
      return
    }
  } catch {}
  if (j.pageUrl) chrome.tabs.create({ url: j.pageUrl })
}

async function pollFileDownloads() {
  const ids = state.jobs.filter((j) => j.status === 'running' && j.plan?.type === 'file' && j.mainDownloadId).map((j) => j.mainDownloadId)
  if (!ids.length) return
  for (const id of ids) {
    const [item] = await chrome.downloads.search({ id }).catch(() => [])
    if (item) state.fileProgress.set(id, { received: item.bytesReceived, total: item.totalBytes > 0 ? item.totalBytes : item.fileSize })
  }
  renderJobs()
}

function bindStatic() {
  const sidebarBtn = $('btn-sidebar')
  sidebarBtn.append(icon('sidebar'))
  sidebarBtn.classList.toggle('hidden', isSidebar || !chrome.sidePanel?.open)
  sidebarBtn.addEventListener('click', () => {
    chrome.sidePanel.open({ windowId: state.windowId }).then(() => window.close()).catch(() => {})
  })
  $('btn-history').append(icon('history'))
  $('btn-history').addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('ui/history.html') }))
  $('btn-settings').append(icon('settings'))
  $('btn-settings').addEventListener('click', () => chrome.runtime.openOptionsPage())
  $('tos-accept').addEventListener('click', () => saveSettings({ tosAccepted: true }))
  $('history-yes').addEventListener('click', () => saveSettings({ historyEnabled: true }))
  $('history-no').addEventListener('click', () => saveSettings({ historyEnabled: false }))
  $('btn-clear').addEventListener('click', () => sendSw('clearCompleted'))
  $('novideo-run').addEventListener('click', async () => {
    let clearCache = $('novideo-cache').checked
    if (clearCache) clearCache = await ensurePermission('browsingData')
    $('novideo-run').disabled = true
    try {
      await sendSw('forceDetect', { tabId: state.tabId, clearCache })
      $('novideo').open = false
    } catch (e) {
      flash(errorText(e.message))
    } finally {
      $('novideo-run').disabled = false
    }
  })
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session') {
    const key = `tab:${state.tabId}`
    let dirty = false
    if (key in changes) {
      state.tab = changes[key].newValue || null
      dirty = true
    }
    if (changes.jobs) {
      state.jobs = changes.jobs.newValue || []
      dirty = true
    }
    if (dirty) render()
  } else if (area === 'local' && changes.settings?.newValue) {
    state.settings = { ...state.settings, ...changes.settings.newValue }
    render()
  }
})

if (isSidebar) {
  document.body.classList.add('sidebar')
  chrome.tabs.onActivated.addListener(() => load())
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && info.url) load()
  })
  chrome.windows.onFocusChanged.addListener(() => load())
}

await initPage()
bindStatic()
await load()
setInterval(pollFileDownloads, 1000)
