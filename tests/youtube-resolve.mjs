// Exercises extension/lib/ytresolve.js with YouTube.js in Node.
// 1) Downloads the current YouTube player script and deciphers synthetic signatureCipher / n values
//    (proves signature + n-sig extraction and the evaluator contract used by sandbox/eval.js).
// 2) Resolves a real video (default Big Buck Bunny, aqz-KE-bpKQ) through the Innertube fallback and
//    downloads 1 MB from one stream. YouTube bot-checks datacenter IPs; that case is reported as SKIP.
// Usage: node tests/youtube-resolve.mjs [videoId]   (needs: cd /tmp/ytjs && npm i youtubei.js@18.3.0)
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolveYoutube, playerIdFromUrl, findHlsManifest } from '../extension/lib/ytresolve.js'

const modules = process.env.YTJS_PATH || '/tmp/ytjs/node_modules'
const require = createRequire(modules + '/noop.js')
const lib = await import(pathToFileURL(require.resolve('youtubei.js')).href)
lib.Log.setLevel(lib.Log.Level.NONE)
// Same contract as the extension's sandbox evaluator: run data.output as a function body.
lib.Platform.shim.eval = (data) => new Function(data.output)()

const videoId = process.argv[2] || 'aqz-KE-bpKQ'
let failed = false
const fail = (m) => {
  console.error('FAIL:', m)
  failed = true
}

// --- 1. decipher against the live player script -----------------------------------------------
const player = await lib.Player.create(undefined, fetch)
console.log('player', player.player_id, 'signature timestamp', player.signature_timestamp)
const base = 'https://rr1---sn-test.googlevideo.com/videoplayback?expire=1&itag=18&c=WEB&n=AbCdEfGhIjKlMnOp'
const s = 'AOq0QJ8wRQIhAP' + 'x'.repeat(60) + 'yz0123456789'
const req = {
  videoId: 'test',
  playerUrl: `https://www.youtube.com/s/player/${player.player_id}/player_ias.vflset/en_US/base.js`,
  formats: [{ itag: 18, url: null, signatureCipher: `s=${encodeURIComponent(s)}&sp=sig&url=${encodeURIComponent(base)}`, mimeType: 'video/mp4' }],
  adaptiveFormats: [{ itag: 140, url: base.replace('itag=18', 'itag=140'), signatureCipher: null, mimeType: 'audio/mp4' }],
}
if (playerIdFromUrl(req.playerUrl) !== player.player_id) fail('playerIdFromUrl')
const page = await resolveYoutube(lib, req, { probe: false })
const u1 = new URL(page.formats[0].url)
const u2 = new URL(page.adaptiveFormats[0].url)
console.log('page source:', page.source, '| sig', u1.searchParams.get('sig')?.slice(0, 16) + '…', '| n', u1.searchParams.get('n'), '| n(direct url)', u2.searchParams.get('n'))
if (page.source !== 'page') fail('expected page source')
if (!u1.searchParams.get('sig') || u1.searchParams.get('sig') === s) fail('signature not transformed')
if (u1.searchParams.get('n') === 'AbCdEfGhIjKlMnOp' || u2.searchParams.get('n') === 'AbCdEfGhIjKlMnOp') fail('n not transformed')
if (u1.searchParams.get('n') !== u2.searchParams.get('n')) fail('n cache mismatch')

// --- 1b. HLS manifest lookup (player requests answered locally) ----------------------------------
// Like YouTube: only a WEB request identifying as Safari gets streamingData.hlsManifestUrl.
const playerCalls = []
const fakeHls = 'https://manifest.googlevideo.com/api/manifest/hls_variant/expire/1/id/test/file/index.m3u8'
const mockFetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url
  if (!url.includes('/youtubei/v1/player')) return fetch(input, init)
  const body = JSON.parse(init?.body ?? (await input.clone().text()))
  const client = body.context?.client || {}
  playerCalls.push({ name: client.clientName, ua: client.userAgent || '' })
  const safari = client.clientName === 'WEB' && /Version\/[\d.]+ Safari/.test(client.userAgent || '')
  const pr = {
    playabilityStatus: { status: 'OK' },
    videoDetails: { videoId: body.videoId, title: 'hls test', lengthSeconds: '10' },
    streamingData: { expiresInSeconds: '21540', formats: [], adaptiveFormats: [], ...(safari ? { hlsManifestUrl: fakeHls } : {}) },
  }
  return new Response(JSON.stringify(pr), { status: 200, headers: { 'content-type': 'application/json' } })
}
try {
  const found = await findHlsManifest(lib, { videoId: 'hlsTest0001' }, { fetch: mockFetch })
  console.log('hls lookup:', found.client, found.url === fakeHls ? 'url ok' : found.url, '| player calls', JSON.stringify(playerCalls.map((c) => c.name + (/Safari/.test(c.ua) ? '/safari' : ''))))
  if (found.url !== fakeHls || found.client !== 'WEB') fail('hls manifest lookup')
} catch (e) {
  fail('hls manifest lookup: ' + e.message + ' ' + (e.detail || '') + ' calls ' + JSON.stringify(playerCalls))
}

// --- 2. real video via Innertube fallback --------------------------------------------------------
try {
  const res = await resolveYoutube(lib, { videoId }, { log: (...a) => console.log('  ', ...a) })
  const all = [...res.formats, ...res.adaptiveFormats]
  console.log(`resolved ${videoId} via ${res.source}: ${res.title} (${res.duration}s), ${all.length} formats`)
  const f = res.formats.find((x) => x.itag === 18) || res.adaptiveFormats.find((x) => x.mimeType.startsWith('video/mp4'))
  const r = await fetch(f.url, { headers: { Range: 'bytes=0-1048575' } })
  const bytes = (await r.arrayBuffer()).byteLength
  console.log(`itag ${f.itag} range download: HTTP ${r.status}, ${bytes} bytes`)
  if (r.status !== 206 || bytes !== 1048576) fail('range download')
} catch (e) {
  if (e.message === 'youtube_blocked') console.log('SKIP real video: YouTube bot-checks this IP ->', e.detail)
  else fail(`${e.message} ${e.detail || ''}`)
}
console.log(failed ? 'YOUTUBE RESOLVE FAILED' : 'YOUTUBE RESOLVE OK')
process.exitCode = failed ? 1 : 0
