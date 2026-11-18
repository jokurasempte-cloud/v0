import { JobContext, runJob } from './engine.js'
import { resolveVideo, findHls } from './youtube.js'

const active = new Map()

function send(msg) {
  return chrome.runtime.sendMessage({ target: 'sw-from-offscreen', ...msg }).catch(() => {})
}

async function start(job) {
  if (active.has(job.id)) return
  const ctx = new JobContext(job.id, job.plan, (p) => send({ type: 'jobProgress', id: job.id, ...p }))
  active.set(job.id, ctx)
  try {
    const out = await runJob(ctx)
    ctx.report(true)
    const files = []
    const all = [{ ...out.main, suffix: '' }, ...out.extras]
    for (const f of all) {
      const blob = new Blob(f.parts, { type: f.mime || 'application/octet-stream' })
      files.push({ blobUrl: URL.createObjectURL(blob), ext: f.ext, size: blob.size, suffix: f.suffix || '' })
    }
    await send({ type: 'jobBlob', id: job.id, files, partial: out.partial })
  } catch (e) {
    const error = ctx.cancelled ? 'cancelled' : e?.message || String(e)
    await send({ type: 'jobError', id: job.id, error })
  } finally {
    active.delete(job.id)
  }
}

function copy(text) {
  const ta = document.getElementById('clipboard')
  ta.value = text
  ta.select()
  return document.execCommand('copy')
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return false
  switch (msg.type) {
    case 'startJob':
      start(msg.job)
      sendResponse({ ok: true })
      break
    case 'stopJob':
      active.get(msg.id)?.stop()
      sendResponse({ ok: true })
      break
    case 'cancelJob':
      active.get(msg.id)?.cancel()
      sendResponse({ ok: true })
      break
    case 'activeJobs':
      sendResponse({ ids: [...active.keys()] })
      break
    case 'revoke':
      for (const u of msg.blobUrls || []) URL.revokeObjectURL(u)
      sendResponse({ ok: true })
      break
    case 'copy':
      sendResponse({ ok: copy(msg.text) })
      break
    case 'ytResolve':
      resolveVideo(msg.request)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((e) => sendResponse({ ok: false, error: e?.message || String(e), detail: e?.detail || '' }))
      return true
    case 'ytHls':
      findHls(msg.request)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((e) => sendResponse({ ok: false, error: e?.message || String(e), detail: e?.detail || '' }))
      return true
    default:
      return false
  }
  return false
})
