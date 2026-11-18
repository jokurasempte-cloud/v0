// Loads each produced file into a <video> element in headless Chrome and reports decoded metadata.
// Usage: node tests/playback-check.mjs /tmp/mh-test-out
import { createServer } from 'node:http'
import { readdirSync, createReadStream, statSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.PUPPETEER_PATH || '/tmp/muxtest/node_modules/puppeteer-core')
const dir = process.argv[2] || '/tmp/mh-test-out'
const types = { mp4: 'video/mp4', m4a: 'audio/mp4', ts: 'video/mp2t', webm: 'video/webm' }

const server = createServer((req, res) => {
  const name = decodeURIComponent(req.url.slice(1))
  if (!name) {
    res.setHeader('content-type', 'text/html')
    return res.end('<!doctype html><title>t</title>')
  }
  const file = path.join(dir, name)
  try {
    statSync(file)
  } catch {
    res.statusCode = 404
    return res.end()
  }
  const size = statSync(file).size
  res.setHeader('content-type', types[name.split('.').pop()] || 'application/octet-stream')
  res.setHeader('accept-ranges', 'bytes')
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
  if (range) {
    const start = range[1] ? +range[1] : 0
    const end = range[2] ? Math.min(+range[2], size - 1) : size - 1
    res.statusCode = 206
    res.setHeader('content-range', `bytes ${start}-${end}/${size}`)
    res.setHeader('content-length', end - start + 1)
    return createReadStream(file, { start, end }).pipe(res)
  }
  res.setHeader('content-length', size)
  createReadStream(file).pipe(res)
}).listen(0)
const port = server.address().port

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage()
await page.goto(`http://127.0.0.1:${port}/`)
let failed = false
for (const f of readdirSync(dir).filter((x) => /\.(mp4|m4a)$/.test(x))) {
  const r = await page.evaluate(async (src) => {
    const v = document.createElement('video')
    v.muted = true
    v.src = src
    document.body.append(v)
    const wait = (ev) => new Promise((res, rej) => { v.addEventListener(ev, res, { once: true }); v.addEventListener('error', () => rej(new Error('media error ' + v.error?.code + ' ' + v.error?.message)), { once: true }); setTimeout(() => rej(new Error('timeout ' + ev)), 15000) })
    try {
      await wait('loadedmetadata')
      const duration = v.duration
      await v.play()
      await new Promise((r) => setTimeout(r, 1200))
      const played = v.currentTime
      v.currentTime = Math.max(0, duration / 2)
      await wait('seeked')
      v.currentTime = Math.max(0, duration - 0.5)
      await wait('seeked')
      await v.play()
      await Promise.race([wait('ended'), new Promise((r) => setTimeout(r, 3000))]).catch(() => {})
      const endReached = v.ended || duration - v.currentTime < 0.6
      const q = v.getVideoPlaybackQuality?.()
      v.remove()
      return { ok: endReached, duration: +duration.toFixed(2), endReached, width: v.videoWidth, height: v.videoHeight, played: +played.toFixed(2), decodedFrames: q?.totalVideoFrames }
    } catch (e) {
      return { ok: false, error: e.message }
    }
  }, `/${f}`)
  if (!r.ok || r.played <= 0) failed = true
  console.log(f.padEnd(32), JSON.stringify(r))
}
await browser.close()
server.close()
process.exit(failed ? 1 : 0)
