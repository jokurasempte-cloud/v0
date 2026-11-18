// Loads extension/ into headless Chrome, opens a page with an MP4, an HLS and a DASH stream,
// checks detection, renders every UI page and runs real downloads through the panel.
// Usage: node tests/extension-e2e.mjs [mp4-file]   (default: /tmp/mh-test-out/hls-aes128.mp4)
import { createServer } from 'node:http'
import { createReadStream, statSync, mkdirSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.PUPPETEER_PATH || '/tmp/muxtest/node_modules/puppeteer-core')
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const mp4 = process.argv[2] || '/tmp/mh-test-out/hls-aes128.mp4'
const shots = '/tmp/v0-workspace/browser/screenshots'
const downloads = '/tmp/mh-e2e-downloads'
mkdirSync(shots, { recursive: true })
mkdirSync(downloads, { recursive: true })

const HLS = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
const DASH = 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd'
const page = `<!doctype html><title>Media Hunter test page</title><h1>Test clip</h1>
<video controls width="320" src="/clip.mp4" poster=""></video>
<script>fetch(${JSON.stringify(HLS)}).catch(()=>{});fetch(${JSON.stringify(DASH)}).catch(()=>{})</script>`

const server = createServer((req, res) => {
  if (req.url === '/clip.mp4') {
    const size = statSync(mp4).size
    res.setHeader('content-type', 'video/mp4')
    res.setHeader('accept-ranges', 'bytes')
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
    if (m) {
      const start = +m[1] || 0
      const end = m[2] ? Math.min(+m[2], size - 1) : size - 1
      res.writeHead(206, { 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 })
      return createReadStream(mp4, { start, end }).pipe(res)
    }
    res.setHeader('content-length', size)
    return createReadStream(mp4).pipe(res)
  }
  res.setHeader('content-type', 'text/html')
  res.end(page)
}).listen(0)
const origin = `http://127.0.0.1:${server.address().port}`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  pipe: true,
  enableExtensions: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,900'],
})
const fail = (msg) => {
  console.error('FAIL:', msg)
  process.exitCode = 1
}

try {
  const extId = await browser.installExtension(path.join(root, 'extension'))
  console.log('installed', extId)
  const cdp = await browser.target().createCDPSession()
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true })

  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes(extId), { timeout: 15000 })
  const sw = await swTarget.worker()
  const swEval = (fn, ...args) => sw.evaluate(fn, ...args)

  await sleep(1500)
  const pages = await browser.pages()
  const welcome = pages.find((p) => p.url().includes('welcome.html'))
  if (welcome) {
    await welcome.setViewport({ width: 900, height: 900 })
    await welcome.screenshot({ path: `${shots}/welcome.png`, fullPage: true })
    console.log('welcome page opened on install')
  } else fail('welcome page not opened')

  const site = await browser.newPage()
  await site.goto(origin, { waitUntil: 'load' })
  await site.evaluate(() => document.querySelector('video').play().catch(() => {}))
  const tabId = await swEval(async (url) => (await chrome.tabs.query({ url: url + '/*' }))[0]?.id, origin)
  let media = []
  for (let i = 0; i < 40; i++) {
    await sleep(500)
    media = (await swEval(async (id) => (await chrome.storage.session.get('tab:' + id))['tab:' + id]?.media || [], tabId)) || []
    if (['file', 'hls', 'dash'].every((k) => media.some((m) => m.kind === k))) break
  }
  console.log('detected:', media.map((m) => `${m.kind}:${m.variants?.length || 0}v:${m.duration ? Math.round(m.duration) + 's' : '-'}`).join(' '))
  for (const k of ['file', 'hls', 'dash']) if (!media.some((m) => m.kind === k)) fail('not detected: ' + k)
  const badge = await swEval(async (id) => chrome.action.getBadgeText({ tabId: id }), tabId)
  console.log('badge:', badge)
  if (badge !== String(media.length)) fail(`badge ${badge} != ${media.length}`)

  const panel = await browser.newPage()
  panel.on('pageerror', (e) => fail('panel error: ' + e.message))
  panel.on('console', (m) => m.type() === 'error' && console.log('panel console:', m.text()))
  await panel.setViewport({ width: 440, height: 760 })
  await panel.goto(`chrome-extension://${extId}/ui/panel.html?tabId=${tabId}`)
  await panel.waitForSelector('#tos-accept', { visible: true })
  await panel.screenshot({ path: `${shots}/panel-tos.png` })
  await panel.click('#tos-accept')
  await panel.waitForSelector('#media-list li', { visible: true })
  await panel.click('#history-yes').catch(() => {})
  await sleep(300)
  await panel.screenshot({ path: `${shots}/panel-media.png`, fullPage: true })
  const titles = await panel.$$eval('#media-list .title', (els) => els.map((e) => e.textContent))
  console.log('panel items:', titles.length, titles)

  const openMenuFor = async (kind) => {
    const idx = await panel.$$eval('#media-list li', (lis, k) => lis.findIndex((li) => li.querySelector('.badge')?.textContent === k), kind)
    if (idx < 0) throw new Error('no item ' + kind)
    const items = await panel.$$('#media-list li')
    return items[idx]
  }

  const fileItem = await openMenuFor('MP4')
  await (await fileItem.$('.split button:last-child')).click()
  await panel.waitForSelector('.menu', { visible: true })
  await panel.screenshot({ path: `${shots}/panel-menu.png`, fullPage: true })
  const menuLabels = await panel.$$eval('.menu button', (b) => b.map((x) => x.textContent))
  console.log('menu:', menuLabels.join(' | '))
  await panel.keyboard.press('Escape')

  await (await fileItem.$('.split button:first-child')).click()
  const hlsItem = await openMenuFor('HLS')
  const select = await hlsItem.$('select')
  if (select) {
    const values = await select.$$eval('option', (o) => o.map((x) => x.value).filter(Boolean))
    await select.select(values[values.length - 1])
  }
  await (await hlsItem.$('.split button:first-child')).click()
  const dashItem = await openMenuFor('DASH')
  await (await dashItem.$('.split button:last-child')).click()
  await panel.waitForSelector('.menu', { visible: true })
  const audioBtn = await panel.$$('.menu button')
  for (const b of audioBtn) if ((await b.evaluate((x) => x.textContent)) === 'Audio only') await b.click()
  await sleep(1500)
  await panel.screenshot({ path: `${shots}/panel-downloading.png`, fullPage: true })

  // Stop the long streams early: the stop path saves what was downloaded as a partial file.
  await sleep(6000)
  const jobs1 = await swEval(async () => (await chrome.storage.session.get('jobs')).jobs || [])
  for (const j of jobs1.filter((x) => x.status === 'running' && x.plan.type !== 'file')) await swEval((id) => chrome.runtime.sendMessage({ target: 'sw', type: 'stopJob', id }).catch(() => {}), j.id)
  let jobs = []
  for (let i = 0; i < 90; i++) {
    await sleep(1000)
    jobs = await swEval(async () => (await chrome.storage.session.get('jobs')).jobs || [])
    if (jobs.length >= 3 && jobs.every((j) => !['running', 'queued'].includes(j.status))) break
  }
  for (const j of jobs) console.log('job', j.kind, j.status, j.quality, j.audioOnly ? 'audio' : '', j.partial ? 'partial' : '', j.error || '', j.savedPath || j.filename)
  if (jobs.length < 3) fail('expected 3 jobs, got ' + jobs.length)
  for (const j of jobs) if (j.status !== 'done') fail(`job ${j.kind} ${j.status} ${j.error || ''}`)
  await sleep(500)
  await panel.screenshot({ path: `${shots}/panel-done.png`, fullPage: true })
  console.log('files:', readdirSync(downloads, { recursive: true }))

  for (const name of ['options', 'history']) {
    const p = await browser.newPage()
    p.on('pageerror', (e) => fail(`${name} error: ` + e.message))
    await p.setViewport({ width: 1000, height: 900 })
    await p.goto(`chrome-extension://${extId}/ui/${name}.html`)
    await sleep(700)
    await p.screenshot({ path: `${shots}/${name}.png`, fullPage: true })
    if (name === 'history') console.log('history:', await p.$eval('#count', (e) => e.textContent))
    if (name === 'options') {
      await p.select('#theme', 'dark')
      await sleep(300)
      const theme = await swEval(async () => (await chrome.storage.local.get('settings')).settings.theme)
      if (theme !== 'dark') fail('options did not save theme')
      await p.screenshot({ path: `${shots}/options-dark.png` })
    }
    await p.close()
  }
  const details = await browser.newPage()
  details.on('pageerror', (e) => fail('details error: ' + e.message))
  await details.setViewport({ width: 1000, height: 900 })
  await details.goto(`chrome-extension://${extId}/ui/details.html?tab=${tabId}&media=${encodeURIComponent(media.find((m) => m.kind === 'hls').id)}`)
  await sleep(500)
  await details.screenshot({ path: `${shots}/details.png`, fullPage: true })
  await panel.reload()
  await sleep(800)
  await panel.screenshot({ path: `${shots}/panel-dark.png`, fullPage: true })
} catch (e) {
  fail(e.stack || e.message)
} finally {
  await browser.close()
  server.close()
}
console.log(process.exitCode ? 'E2E FAILED' : 'E2E OK')
