import { getSettings, updateSettings } from '../lib/settings.js'
import { buildFilename, cleanTitle, findNamingRule, evaluateNamingRuleInPage } from '../lib/naming.js'
import { addHistory } from '../lib/history.js'
import { uid, hostOf, domainMatches, sanitizeFilename, sanitizeSubdir, fileNameFromUrl } from '../lib/util.js'
import * as store from './store.js'
import { ensureRefererRule } from './net.js'

let jobs = null
let saveTimer = null
let creatingOffscreen = null

async function loadJobs() {
  if (jobs) return jobs
  const { jobs: saved } = await chrome.storage.session.get('jobs')
  jobs = Array.isArray(saved) ? saved : []
  return jobs
}

function saveJobs(immediate = false) {
  clearTimeout(saveTimer)
  const run = () => chrome.storage.session.set({ jobs }).catch(() => {})
  if (immediate) return run()
  saveTimer = setTimeout(run, 150)
}

export async function listJobs() {
  return loadJobs()
}

async function getJob(id) {
  await loadJobs()
  return jobs.find((j) => j.id === id) || null
}

export async function reconcileJobs() {
  await loadJobs()
  const running = jobs.filter((j) => j.status === 'running' && j.plan.type !== 'file' && !j.blobDelivered)
  if (!running.length) return
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
  let active = []
  if (ctx.length) {
    try {
      active = (await sendToOffscreen({ type: 'activeJobs' }))?.ids || []
    } catch {}
  }
  for (const j of running) {
    if (!active.includes(j.id)) Object.assign(j, { status: 'error', error: 'interrupted', finishedAt: Date.now() })
  }
  saveJobs(true)
  pump()
}

export async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
  if (ctx.length) return
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: 'offscreen/offscreen.html',
        reasons: ['BLOBS', 'CLIPBOARD', 'IFRAME_SCRIPTING'],
        justification: 'Assemble streamed video segments into downloadable files, copy media links and resolve YouTube stream URLs in a sandboxed frame.',
      })
      .finally(() => (creatingOffscreen = null))
  }
  await creatingOffscreen
}

export async function sendToOffscreen(msg, attempts = 10) {
  await ensureOffscreen()
  for (let i = 0; i < attempts; i++) {
    try {
      return await chrome.runtime.sendMessage({ target: 'offscreen', ...msg })
    } catch (e) {
      if (i === attempts - 1) throw e
      await new Promise((r) => setTimeout(r, 100))
    }
  }
}

export async function copyText(text) {
  try {
    await sendToOffscreen({ type: 'copy', text })
    return true
  } catch {
    return false
  }
}

export function pickVariant(variants, pref) {
  if (!variants?.length) return null
  const vids = variants.filter((v) => !v.audioOnly)
  if (!vids.length) return variants[0]
  const sorted = [...vids].sort((a, b) => (b.height || 0) - (a.height || 0) || rankContainer(a) - rankContainer(b) || (b.bandwidth || 0) - (a.bandwidth || 0))
  if (pref === 'highest' || !sorted[0].height) return sorted[0]
  const target = parseInt(pref, 10)
  return sorted.find((v) => (v.height || 0) <= target) || sorted[sorted.length - 1]
}

function rankContainer(v) {
  return v.container === 'webm' ? 1 : 0
}

export function pickAudio(tracks, settings, variant) {
  if (!tracks?.length) return null
  let list = tracks
  if (variant?.audioGroup) {
    const grouped = tracks.filter((t) => t.groupId === variant.audioGroup)
    if (grouped.length) list = grouped
  }
  if (variant?.container) {
    const same = list.filter((t) => !t.container || t.container === variant.container)
    if (same.length) list = same
  }
  for (const lang of settings.preferredAudioLangs || []) {
    const hit = list.find((t) => t.lang && t.lang.toLowerCase().startsWith(lang.toLowerCase()))
    if (hit) return hit
  }
  if (settings.preferOriginalAudio) {
    const orig = list.find((t) => t.original)
    if (orig) return orig
  }
  return list.find((t) => t.isDefault) || list[0]
}

function pickSubtitles(subs, settings) {
  if (!settings.downloadSubtitles || !subs?.length) return []
  const langs = settings.subtitleLangs || []
  if (!langs.length) return subs.slice(0, 5)
  const out = []
  for (const lang of langs) {
    const hit = subs.find((s) => s.lang && s.lang.toLowerCase().startsWith(lang.toLowerCase()) && !out.includes(s))
    if (hit) out.push(hit)
  }
  return out
}

async function resolveTitle(tabId, media, settings) {
  const host = hostOf(media.pageUrl || '')
  const rule = findNamingRule(settings.namingRules, host)
  if (rule && tabId >= 0) {
    try {
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: evaluateNamingRuleInPage, args: [rule.type, rule.selector] })
      if (res?.result) return res.result
    } catch {}
  }
  if ((media.kind === 'youtube' || media.source === 'youtube') && media.title) return media.title
  const tab = await store.getTab(tabId)
  const pageTitle = cleanTitle(media.pageTitle || tab?.pageTitle || '', host)
  return pageTitle || media.title || fileNameFromUrl(media.url) || 'video'
}

function buildPlan(media, variant, audio, subtitles, audioOnly, settings) {
  const common = { concurrency: settings.segmentConcurrency, retries: settings.retries, convertToMp4: settings.convertToMp4, live: !!media.live }
  const subs = subtitles.map((s) => ({ url: s.url, lang: s.lang || s.name || 'sub', format: s.format }))
  if (media.kind === 'file') return { type: 'file', url: media.url }
  if (media.kind === 'hls') {
    if (audioOnly && audio) return { ...common, type: 'hls', url: audio.url, audioUrl: null, audioOnly: true, subtitles: subs }
    const text = media.hlsType === 'media' ? media.playlistText : undefined
    return { ...common, type: 'hls', url: variant.url, playlistText: text, audioUrl: audio?.url || null, audioOnly, subtitles: subs }
  }
  if (media.kind === 'dash') {
    return {
      ...common,
      type: 'dash',
      url: media.url,
      manifestText: media.manifestText,
      videoRepId: audioOnly ? null : variant?.audioOnly ? null : variant?.repId,
      audioRepId: audio?.repId || (variant?.audioOnly ? variant.repId : null),
      audioOnly,
      subtitles: subs,
    }
  }
  if (media.kind === 'youtube') {
    if (audioOnly) return { ...common, type: 'chunked', video: null, audio: audio && { url: audio.url, size: audio.size, container: audio.container } }
    return {
      ...common,
      type: 'chunked',
      video: { url: variant.url, size: variant.size, container: variant.container },
      audio: variant.adaptive && audio ? { url: audio.url, size: audio.size, container: audio.container } : null,
    }
  }
  throw new Error('Unsupported media')
}

export async function startDownload({ tabId, mediaId, variantId, audioTrackId, action = 'download', title }) {
  const settings = await getSettings()
  const media = await store.findMedia(tabId, mediaId)
  if (!media) throw new Error('Media not found')
  if (media.drm) throw new Error('drm')
  if (media.resolving) throw new Error('resolving')
  if (media.unsupported) throw new Error(media.unsupportedReason && media.unsupportedReason !== 'none' ? media.unsupportedReason : 'unsupported')
  const host = hostOf(media.pageUrl || media.url)
  const audioOnly = action === 'audio' || !!media.audioOnly || settings.audioOnlySites.some((d) => domainMatches(host, d))
  const variant = media.variants?.find((v) => v.id === variantId) || pickVariant(media.variants, settings.preferredQuality)
  const audio = media.audioTracks?.find((a) => a.id === audioTrackId) || pickAudio(media.audioTracks, settings, variant)
  if (media.kind === 'youtube' && audioOnly && !audio) throw new Error('noaudio')
  const subtitles = pickSubtitles(media.subtitles, settings)
  const plan = buildPlan(media, variant, audio, subtitles, audioOnly, settings)

  await ensureRefererRule(media.url, media.pageUrl)
  for (const u of [variant?.url, audio?.url]) if (u) await ensureRefererRule(u, media.pageUrl)

  const resolvedTitle = title ? sanitizeFilename(title) : await resolveTitle(tabId, media, settings)
  const quality = audioOnly ? 'audio' : variant?.label && variant.label !== 'auto' ? variant.label.split(' ')[0] : ''
  const ext = media.kind === 'file' ? media.ext || 'mp4' : audioOnly ? 'm4a' : variant?.container === 'webm' ? 'webm' : 'mp4'
  const fullName = buildFilename({
    template: settings.filenameTemplate,
    title: resolvedTitle,
    pageTitle: media.pageTitle,
    domain: host,
    quality,
    filename: fileNameFromUrl(media.url),
    ext,
    subdirectory: settings.subdirectory,
  })
  let incognito = false
  try {
    incognito = (await chrome.tabs.get(tabId)).incognito
  } catch {}

  await loadJobs()
  const job = {
    id: uid('j'),
    tabId,
    mediaId,
    status: 'queued',
    title: resolvedTitle,
    filename: fullName,
    baseName: fullName.replace(/\.[^./]+$/, ''),
    ext,
    quality,
    audioOnly,
    saveAs: action === 'downloadAs' || settings.alwaysSaveAs,
    kind: media.kind,
    live: !!media.live,
    url: media.url,
    pageUrl: media.pageUrl,
    thumbnail: media.thumbnail,
    size: media.size || variant?.size || 0,
    plan,
    progress: 0,
    bytes: 0,
    speed: 0,
    downloadIds: [],
    blobUrls: [],
    incognito,
    createdAt: Date.now(),
  }
  jobs.unshift(job)
  if (jobs.length > 100) jobs.length = 100
  saveJobs(true)
  pump()
  return job
}

let pumping = false
export async function pump() {
  if (pumping) return
  pumping = true
  try {
    await loadJobs()
    const settings = await getSettings()
    let running = jobs.filter((j) => j.status === 'running').length
    const queued = jobs.filter((j) => j.status === 'queued').reverse()
    for (const job of queued) {
      if (running >= Math.max(1, settings.maxParallel)) break
      running++
      job.status = 'running'
      job.startedAt = Date.now()
      saveJobs(true)
      runJob(job).catch((e) => failJob(job.id, e?.message || String(e)))
    }
  } finally {
    pumping = false
  }
}

async function runJob(job) {
  if (job.plan.type === 'file') {
    const downloadId = await chrome.downloads.download({ url: job.plan.url, filename: job.filename, saveAs: job.saveAs, conflictAction: 'uniquify' })
    job.downloadIds = [downloadId]
    job.mainDownloadId = downloadId
    saveJobs(true)
    await checkAlreadyComplete(job)
    return
  }
  await sendToOffscreen({ type: 'startJob', job: { id: job.id, plan: job.plan } })
}

export async function handleOffscreenMessage(msg) {
  const job = await getJob(msg.id)
  if (!job) return
  if (msg.type === 'jobProgress') {
    Object.assign(job, { progress: msg.progress, bytes: msg.bytes, speed: msg.speed, done: msg.done, total: msg.total, recorded: msg.recorded })
    saveJobs()
  } else if (msg.type === 'jobError') {
    if (msg.error === 'cancelled') {
      Object.assign(job, { status: 'cancelled', finishedAt: Date.now() })
      saveJobs(true)
      pump()
    } else {
      await failJob(job.id, msg.error)
    }
  } else if (msg.type === 'jobBlob') {
    job.blobDelivered = true
    job.size = msg.files.reduce((s, f) => s + (f.size || 0), 0)
    job.progress = 1
    const ids = []
    for (const file of msg.files) {
      const name = `${job.baseName}${file.suffix || ''}.${file.ext}`
      if (!file.suffix) job.filename = name
      job.blobUrls.push(file.blobUrl)
      try {
        const id = await chrome.downloads.download({ url: file.blobUrl, filename: name, saveAs: job.saveAs && !file.suffix, conflictAction: 'uniquify' })
        ids.push(id)
        if (!file.suffix) job.mainDownloadId = id
      } catch (e) {
        if (!file.suffix) {
          await failJob(job.id, e?.message || 'download failed')
          return
        }
      }
    }
    job.downloadIds = ids
    job.partial = !!msg.partial
    saveJobs(true)
    await checkAlreadyComplete(job)
  }
}

async function checkAlreadyComplete(job) {
  if (!job.mainDownloadId) return
  const [item] = await chrome.downloads.search({ id: job.mainDownloadId }).catch(() => [])
  if (item?.state === 'complete') await completeJob(job)
}

async function failJob(id, error) {
  const job = await getJob(id)
  if (!job) return
  Object.assign(job, { status: 'error', error, finishedAt: Date.now() })
  saveJobs(true)
  revokeBlobs(job)
  const settings = await getSettings()
  if (settings.notifications && (!job.incognito || settings.privateNotifications)) {
    chrome.notifications.create('err:' + job.id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: chrome.i18n.getMessage('notif_failed_title'),
      message: `${job.title}\n${error}`,
    })
  }
  pump()
}

function revokeBlobs(job) {
  if (job.blobUrls?.length) sendToOffscreen({ type: 'revoke', blobUrls: job.blobUrls }).catch(() => {})
}

export async function onDownloadChanged(delta) {
  await loadJobs()
  const job = jobs.find((j) => j.downloadIds?.includes(delta.id))
  if (!job || delta.id !== job.mainDownloadId) {
    if (job && delta.state?.current && job.downloadIds.every(Boolean)) maybeRevokeAll(job)
    return
  }
  if (delta.filename?.current) job.savedPath = delta.filename.current
  if (delta.state?.current === 'complete') {
    await completeJob(job)
  } else if (delta.state?.current === 'interrupted') {
    const err = delta.error?.current || 'interrupted'
    if (err === 'USER_CANCELED') {
      Object.assign(job, { status: 'cancelled', finishedAt: Date.now() })
      saveJobs(true)
      revokeBlobs(job)
      pump()
    } else {
      await failJob(job.id, err)
    }
  }
}

async function maybeRevokeAll(job) {
  const items = await chrome.downloads.search({}).catch(() => [])
  const mine = items.filter((i) => job.downloadIds.includes(i.id))
  if (mine.every((i) => i.state !== 'in_progress')) revokeBlobs(job)
}

async function completeJob(job) {
  if (job.status === 'done') return
  job.status = 'done'
  const [item] = await chrome.downloads.search({ id: job.mainDownloadId }).catch(() => [])
  Object.assign(job, { status: 'done', progress: 1, finishedAt: Date.now(), savedPath: item?.filename || job.savedPath, size: item?.fileSize || job.size })
  saveJobs(true)
  setTimeout(() => maybeRevokeAll(job), 2000)
  const settings = await getSettings()
  await updateSettings({ downloadsCount: (settings.downloadsCount || 0) + 1 })
  if (settings.historyEnabled && !job.incognito) {
    await addHistory({
      id: job.id,
      title: job.title,
      filename: job.savedPath || job.filename,
      url: job.url,
      pageUrl: job.pageUrl,
      domain: hostOf(job.pageUrl || job.url),
      thumbnail: job.thumbnail,
      size: job.size,
      quality: job.quality,
      kind: job.kind,
      audioOnly: job.audioOnly,
      partial: !!job.partial,
      downloadId: job.mainDownloadId,
      date: Date.now(),
    })
  }
  if (settings.notifications && (!job.incognito || settings.privateNotifications)) {
    chrome.notifications.create('ok:' + job.id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
      title: chrome.i18n.getMessage(job.partial ? 'notif_partial_title' : 'notif_done_title'),
      message: job.title,
    })
  }
  pump()
}

export async function onNotificationClicked(notificationId) {
  const id = notificationId.split(':')[1]
  const job = await getJob(id)
  if (job?.mainDownloadId) chrome.downloads.show(job.mainDownloadId)
  chrome.notifications.clear(notificationId)
}

export async function stopJob(id) {
  const job = await getJob(id)
  if (!job) return
  if (job.status === 'queued') {
    Object.assign(job, { status: 'cancelled', finishedAt: Date.now() })
    saveJobs(true)
    return
  }
  if (job.plan.type === 'file') return cancelJob(id)
  await sendToOffscreen({ type: 'stopJob', id }).catch(() => {})
}

export async function cancelJob(id) {
  const job = await getJob(id)
  if (!job) return
  if (job.status === 'queued') {
    Object.assign(job, { status: 'cancelled', finishedAt: Date.now() })
    saveJobs(true)
    return
  }
  if (job.plan.type === 'file' || job.blobDelivered) {
    for (const d of job.downloadIds || []) await chrome.downloads.cancel(d).catch(() => {})
    Object.assign(job, { status: 'cancelled', finishedAt: Date.now() })
    saveJobs(true)
    pump()
    return
  }
  await sendToOffscreen({ type: 'cancelJob', id }).catch(() => {})
}

export async function retryJob(id) {
  const job = await getJob(id)
  if (!job) return
  Object.assign(job, { status: 'queued', error: null, progress: 0, bytes: 0, speed: 0, downloadIds: [], blobUrls: [], blobDelivered: false, mainDownloadId: null, finishedAt: null, partial: false })
  saveJobs(true)
  pump()
}

export async function removeJob(id) {
  await loadJobs()
  const job = jobs.find((j) => j.id === id)
  if (job) revokeBlobs(job)
  jobs = jobs.filter((j) => j.id !== id)
  saveJobs(true)
}

export async function clearCompleted() {
  await loadJobs()
  jobs = jobs.filter((j) => j.status === 'running' || j.status === 'queued')
  saveJobs(true)
}

export async function deleteFile(id) {
  const job = await getJob(id)
  if (!job?.mainDownloadId) return
  for (const d of job.downloadIds) {
    await chrome.downloads.removeFile(d).catch(() => {})
    await chrome.downloads.erase({ id: d }).catch(() => {})
  }
  await removeJob(id)
}

export function subdirValid(dir) {
  return sanitizeSubdir(dir) === String(dir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}
