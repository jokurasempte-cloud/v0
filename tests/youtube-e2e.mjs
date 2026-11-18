// End-to-end YouTube signature path inside the real extension, without depending on YouTube's
// bot check (which blocks datacenter IPs). A watch page on https://www.youtube.com is served by
// request interception; its ytInitialPlayerResponse only has signatureCipher formats whose stream
// URLs point at a local server. The extension must: capture the response (content/hook.js), resolve
// it in the offscreen document with YouTube.js + the live player script, evaluate the extracted
// functions in sandbox/eval.html, then download with the deciphered sig / n parameters.
// Usage: node tests/youtube-e2e.mjs   (needs /tmp/mh-test-out from tests/engine.test.mjs)
import { createServer } from 'node:http'
import { createReadStream, statSync, mkdirSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.PUPPETEER_PATH || '/tmp/muxtest/node_modules/puppeteer-core')
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const shots = '/tmp/v0-workspace/browser/screenshots'
const downloads = path.join(os.homedir(), 'Downloads')
mkdirSync(shots, { recursive: true })
mkdirSync(downloads, { recursive: true })

const FILES = { 18: '/tmp/mh-test-out/hls-aes128.mp4', 140: '/tmp/mh-test-out/hls-ts-audio.m4a' }
const N_IN = 'MhTestNParam0123'
const S_IN = 'AOq0QJ8wRQIhAP' + 'q'.repeat(60) + 'rs0123456789'
const seen = []

const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  const file = FILES[u.searchParams.get('itag')]
  if (!u.pathname.startsWith('/videoplayback') || !file) return res.writeHead(404).end()
  seen.push({ itag: u.searchParams.get('itag'), sig: u.searchParams.get('sig'), n: u.searchParams.get('n'), range: req.headers.range || '' })
  // Like googlevideo: a stream URL without a deciphered signature is rejected.
  if (!u.searchParams.get('sig') || u.searchParams.get('n') === N_IN) return res.writeHead(403).end()
  const size = statSync(file).size
  res.setHeader('accept-ranges', 'bytes')
  res.setHeader('content-type', file.endsWith('.m4a') ? 'audio/mp4' : 'video/mp4')
  const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
  if (m) {
    const start = +m[1] || 0
    const end = m[2] ? Math.min(+m[2], size - 1) : size - 1
    res.writeHead(206, { 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 })
    return createReadStream(file, { start, end }).pipe(res)
  }
  res.setHeader('content-length', size)
  createReadStream(file).pipe(res)
}).listen(0)
const origin = `http://127.0.0.1:${server.address().port}`

const iframeApi = await (await fetch('https://www.youtube.com/iframe_api')).text()
const playerId = /player\\?\/([\w-]+)\\?\//.exec(iframeApi)?.[1]
if (!playerId) throw new Error('could not read current player id')
const cipher = (itag) => `s=${encodeURIComponent(S_IN)}&sp=sig&url=${encodeURIComponent(`${origin}/videoplayback?itag=${itag}&c=WEB&expire=9999999999&n=${N_IN}`)}`
const VIDEO_ID = 'mhTest00001'
const HLS_URL = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
const playerResponse = {
  playabilityStatus: { status: 'OK' },
  videoDetails: { videoId: VIDEO_ID, title: 'Media Hunter cipher test', lengthSeconds: '60', isLive: false, thumbnail: { thumbnails: [] } },
  streamingData: {
    expiresInSeconds: '21540',
    // A Safari-style response also carries an HLS manifest; the panel must list it next to FMT.
    hlsManifestUrl: HLS_URL,
    formats: [{ itag: 18, signatureCipher: cipher(18), mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', bitrate: 500000, width: 640, height: 360, qualityLabel: '360p', contentLength: String(statSync(FILES[18]).size) }],
    adaptiveFormats: [{ itag: 140, signatureCipher: cipher(140), mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 128000, contentLength: String(statSync(FILES[140]).size), audioTrack: null }],
  },
}
const watchHtml = `<!doctype html><title>${playerResponse.videoDetails.title} - YouTube</title><h1>cipher test</h1>
<script>var ytcfg={data_:{PLAYER_JS_URL:'/s/player/${playerId}/player_ias.vflset/en_US/base.js',VISITOR_DATA:''},get(k){return this.data_[k]}};
var ytInitialPlayerResponse=${JSON.stringify(playerResponse)};</script>`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = (msg) => {
  console.error('FAIL:', msg)
  process.exitCode = 1
}
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: true, pipe: true, enableExtensions: true, args: ['--no-sandbox', '--window-size=1280,900'] })
try {
  const extId = await browser.installExtension(path.join(root, 'extension'))
  const sw = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extId), { timeout: 15000 })).worker()
  sw.on('console', (m) => console.log('sw console:', m.text()))
  const swEval = (fn, ...args) => sw.evaluate(fn, ...args)
  console.log('player id', playerId)

  const site = await browser.newPage()
  await site.setRequestInterception(true)
  site.on('request', (r) => (r.url().startsWith('https://www.youtube.com/watch') ? r.respond({ status: 200, contentType: 'text/html', body: watchHtml }) : r.continue()))
  await site.goto(`https://www.youtube.com/watch?v=${VIDEO_ID}`, { waitUntil: 'load' })
  const tabId = await swEval(async () => (await chrome.tabs.query({ url: 'https://www.youtube.com/*' }))[0]?.id)

  let media
  const t0 = Date.now()
  for (let i = 0; i < 90; i++) {
    await sleep(500)
    media = ((await swEval(async (id) => (await chrome.storage.session.get('tab:' + id))['tab:' + id]?.media || [], tabId)) || []).find((m) => m.kind === 'youtube')
    if (media && !media.resolving) break
  }
  console.log(`youtube media after ${Date.now() - t0}ms:`, media && { resolving: media.resolving, unsupported: media.unsupported, reason: media.unsupportedReason, variants: media.variants?.map((v) => v.label), audio: media.audioTracks?.map((a) => a.name) })
  if (!media) throw new Error('youtube media not detected')
  if (media.unsupported || media.resolving || !media.variants?.length || !media.audioTracks?.length) throw new Error('youtube media not resolved')
  const v = new URL(media.variants[0].url)
  console.log('deciphered: sig', v.searchParams.get('sig')?.slice(0, 16) + '…', 'n', v.searchParams.get('n'))
  if (v.searchParams.get('sig') === S_IN || v.searchParams.get('n') === N_IN) fail('URL not deciphered')

  const panel = await browser.newPage()
  panel.on('pageerror', (e) => fail('panel error: ' + e.message))
  await panel.setViewport({ width: 440, height: 640 })
  await panel.goto(`chrome-extension://${extId}/ui/panel.html?tabId=${tabId}`)
  await panel.waitForSelector('#tos-accept', { visible: true })
  await panel.click('#tos-accept')
  await panel.waitForSelector('#media-list li', { visible: true })
  await panel.click('#history-no').catch(() => {})
  let hls
  for (let i = 0; i < 40 && !hls; i++) {
    hls = ((await swEval(async (id) => (await chrome.storage.session.get('tab:' + id))['tab:' + id]?.media || [], tabId)) || []).find((m) => m.key === 'yt-hls:' + VIDEO_ID)
    if (!hls) await sleep(500)
  }
  console.log('youtube hls media:', hls && { title: hls.title, videoId: hls.videoId, variants: hls.variants?.map((v) => v.label) })
  if (!hls?.variants?.length) fail('youtube HLS manifest not listed')
  else if (hls.title !== playerResponse.videoDetails.title) fail('HLS entry title ' + hls.title)
  await sleep(500)
  const badges = await panel.$$eval('#media-list li', (lis) => lis.map((li) => li.querySelector('.meta .badge')?.textContent))
  console.log('panel badges:', badges)
  if (badges[0] !== 'FMT' || !badges.includes('HLS')) fail('expected FMT first and an HLS row, got ' + badges)
  await panel.screenshot({ path: `${shots}/youtube-panel.png`, fullPage: true })
  await panel.click('#media-list li .split button:first-child')
  await sleep(500)
  await panel.click('#media-list li .split button:last-child')
  await panel.waitForSelector('.menu', { visible: true })
  await panel.$$eval('.menu button', (b) => b.find((x) => x.textContent === 'Audio only')?.click())

  let jobs = []
  for (let i = 0; i < 60; i++) {
    await sleep(1000)
    jobs = await swEval(async () => (await chrome.storage.session.get('jobs')).jobs || [])
    if (jobs.length >= 2 && jobs.every((j) => !['running', 'queued'].includes(j.status))) break
  }
  await panel.screenshot({ path: `${shots}/youtube-panel-done.png`, fullPage: true })
  for (const j of jobs) console.log('job', j.kind, j.status, j.quality || '', j.audioOnly ? 'audio' : '', j.error || '', j.filename, '->', j.savedPath)
  if (jobs.length < 2) fail('expected 2 jobs, got ' + jobs.length)
  for (const j of jobs) if (j.status !== 'done') fail(`job ${j.status} ${j.error || ''}`)
  const ranged = seen.filter((s) => s.range && s.range !== 'bytes=0-1')
  console.log('stream requests:', seen.length, 'ranged:', ranged.length, 'all deciphered:', ranged.every((s) => s.sig && s.n !== N_IN))
  if (!ranged.length || !ranged.every((s) => s.sig && s.n !== N_IN)) fail('downloads did not use deciphered URLs')
  console.log('files:', readdirSync(downloads))
} catch (e) {
  fail(e.stack || e.message)
} finally {
  await browser.close()
  server.close()
}
console.log(process.exitCode ? 'YOUTUBE E2E FAILED' : 'YOUTUBE E2E OK')
