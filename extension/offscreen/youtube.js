// YouTube stream resolution inside the offscreen document. YouTube.js is loaded lazily (it's large)
// and its JavaScript evaluator is routed to the sandboxed iframe in sandbox/eval.html.
import { resolveYoutube, findHlsManifest } from '../lib/ytresolve.js'

let frame = null
let frameReady = null
let seq = 0
const pending = new Map()

window.addEventListener('message', (event) => {
  const msg = event.data
  if (!frame || event.source !== frame.contentWindow || msg?.__mhEval !== true || msg.ready) return
  const p = pending.get(msg.id)
  if (!p) return
  pending.delete(msg.id)
  clearTimeout(p.timer)
  if (msg.ok) p.resolve(msg.result)
  else p.reject(new Error(msg.error))
})

function ensureFrame() {
  if (frameReady) return frameReady
  frameReady = new Promise((resolve, reject) => {
    frame = document.createElement('iframe')
    frame.src = chrome.runtime.getURL('sandbox/eval.html')
    frame.hidden = true
    const onReady = (event) => {
      if (event.source === frame.contentWindow && event.data?.__mhEval === true && event.data.ready) {
        window.removeEventListener('message', onReady)
        clearTimeout(timer)
        resolve()
      }
    }
    const timer = setTimeout(() => {
      window.removeEventListener('message', onReady)
      frameReady = null
      frame?.remove()
      reject(new Error('evaluator sandbox did not load'))
    }, 10000)
    window.addEventListener('message', onReady)
    document.body.append(frame)
  })
  return frameReady
}

export async function sandboxEval(code) {
  await ensureFrame()
  const id = ++seq
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('evaluator timeout'))
    }, 15000)
    pending.set(id, { resolve, reject, timer })
    frame.contentWindow.postMessage({ __mhEval: true, id, code }, '*')
  })
}

let libPromise = null
function loadLib() {
  if (!libPromise) {
    libPromise = import('../vendor/youtubei.min.js').then((lib) => {
      lib.Log.setLevel(lib.Log.Level.ERROR)
      lib.Platform.shim.eval = (data) => sandboxEval(data.output)
      return { lib, cache: new lib.UniversalCache(true) }
    })
    libPromise.catch(() => (libPromise = null))
  }
  return libPromise
}

const inflight = new Map()

export function resolveVideo(req) {
  const key = JSON.stringify([req.videoId, req.playerUrl, req.formats?.length, req.adaptiveFormats?.length, req.adaptiveFormats?.[0]?.url || req.adaptiveFormats?.[0]?.signatureCipher])
  if (inflight.has(key)) return inflight.get(key)
  const p = (async () => {
    const { lib, cache } = await loadLib()
    return resolveYoutube(lib, req, { cache, log: (...a) => console.debug('[media-hunter][yt]', ...a) })
  })().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

export function findHls(req) {
  const key = 'hls:' + req.videoId
  if (inflight.has(key)) return inflight.get(key)
  const p = (async () => {
    const { lib, cache } = await loadLib()
    const found = await findHlsManifest(lib, req, { cache })
    console.debug('[media-hunter][yt] hls manifest via', found.client)
    return found
  })().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}
