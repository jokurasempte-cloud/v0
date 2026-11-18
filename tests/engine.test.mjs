// Node integration tests for the parsers and the download engine against public test streams.
// Usage: node tests/engine.test.mjs [outDir]
import { createRequire } from 'node:module'
import { writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parsePlaylist } from '../extension/lib/hls.js'
import { parseMpd } from '../extension/lib/dash.js'
import { describeFmp4 } from '../extension/lib/mp4.js'
import { JobContext, runJob } from '../extension/offscreen/engine.js'
import { sanitizeFilename, parseIsoDuration } from '../extension/lib/util.js'
import { buildFilename, cleanTitle } from '../extension/lib/naming.js'

const require = createRequire(import.meta.url)
try {
  globalThis.muxjs = require('mux.js')
} catch {
  globalThis.muxjs = require('/tmp/muxtest/node_modules/mux.js')
}

const OUT = process.argv[2] || '/tmp/mh-test-out'
mkdirSync(OUT, { recursive: true })

function unitTests() {
  const master = parsePlaylist(
    `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="tr",NAME="Türkçe",DEFAULT=YES,URI="audio/tr.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="en",NAME="English",URI="subs/en.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2",AUDIO="aud",SUBTITLES="subs"
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud"
https://cdn.example.com/high/index.m3u8?token=1
`,
    'https://example.com/video/master.m3u8',
  )
  assert.equal(master.type, 'master')
  assert.equal(master.variants[0].height, 1080)
  assert.equal(master.variants[1].url, 'https://example.com/video/low/index.m3u8')
  assert.equal(master.media[0].url, 'https://example.com/video/audio/tr.m3u8')
  assert.equal(master.media[1].type, 'SUBTITLES')

  const media = parsePlaylist(
    `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:10
#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x000102030405060708090a0b0c0d0e0f
#EXTINF:6.0,
s10.ts
#EXT-X-BYTERANGE:1000@0
#EXTINF:4.5,
all.ts
#EXT-X-BYTERANGE:500
#EXTINF:4.5,
all.ts
#EXT-X-ENDLIST`,
    'https://e.com/a/b.m3u8',
  )
  assert.equal(media.type, 'media')
  assert.equal(media.segments.length, 3)
  assert.equal(media.segments[0].seq, 10)
  assert.equal(media.segments[0].key.url, 'https://e.com/a/key.bin')
  assert.deepEqual(media.segments[2].range, { offset: 1000, length: 500 })
  assert.equal(media.live, false)
  assert.equal(Math.round(media.duration * 10), 150)

  const drm = parsePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x",KEYFORMAT="com.apple.streamingkeydelivery"\n#EXTINF:4,\na.ts\n', 'https://x/y.m3u8')
  assert.equal(drm.drm, true)

  const mpd = parseMpd(
    `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT0H0M20.0S">
  <BaseURL>https://cdn.example.com/v/</BaseURL>
  <Period>
    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">
      <SegmentTemplate timescale="1000" duration="4000" startNumber="1" media="$RepresentationID$/seg-$Number%03d$.m4s" initialization="$RepresentationID$/init.mp4"/>
      <Representation id="v720" bandwidth="2000000" width="1280" height="720" codecs="avc1.4d401f"/>
      <Representation id="v1080" bandwidth="4000000" width="1920" height="1080" codecs="avc1.640028"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" lang="en">
      <SegmentTemplate timescale="48000" media="a/$Time$.m4s" initialization="a/init.mp4">
        <SegmentTimeline><S t="0" d="192000" r="2"/><S d="96000"/></SegmentTimeline>
      </SegmentTemplate>
      <Representation id="a1" bandwidth="128000" codecs="mp4a.40.2"/>
    </AdaptationSet>
    <AdaptationSet mimeType="video/mp4"><ContentProtection schemeIdUri="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"/>
      <Representation id="drm" bandwidth="1" width="10" height="10"><BaseURL>x.mp4</BaseURL></Representation>
    </AdaptationSet>
  </Period>
</MPD>`,
    'https://example.com/m.mpd',
  )
  assert.equal(mpd.duration, 20)
  assert.equal(mpd.video[0].id, 'v1080')
  assert.equal(mpd.video[0].segments.length, 5)
  assert.equal(mpd.video[0].segments[2].url, 'https://cdn.example.com/v/v1080/seg-003.m4s')
  assert.equal(mpd.video[0].init.url, 'https://cdn.example.com/v/v1080/init.mp4')
  assert.equal(mpd.audio[0].segments.length, 4)
  assert.equal(mpd.audio[0].segments[3].url, 'https://cdn.example.com/v/a/576000.m4s')
  assert.equal(mpd.drm, true)

  assert.equal(sanitizeFilename('a/b:c*?"<>|d. '), 'a b c d')
  assert.equal(parseIsoDuration('PT1H2M3.5S'), 3723.5)
  assert.equal(cleanTitle('(3) Great video - YouTube', 'youtube.com'), 'Great video')
  assert.equal(buildFilename({ template: '{title} [{quality}]', title: 'Hello', quality: '720p', ext: 'mp4', subdirectory: 'Videos/Hunter' }), 'Videos/Hunter/Hello [720p].mp4')
  console.log('unit tests: ok')
}

async function engineCase(name, plan, maxSegments = 8) {
  const t0 = Date.now()
  const ctx = new JobContext(name, { concurrency: 4, retries: 2, convertToMp4: true, ...plan }, (p) => {
    if (p.done >= maxSegments) ctx.stop()
  })
  const out = await runJob(ctx)
  const bytes = out.main.parts.reduce((s, p) => s + (p.byteLength ?? p.length), 0)
  const file = `${OUT}/${name}.${out.main.ext}`
  writeFileSync(file, Buffer.concat(out.main.parts.map((p) => Buffer.from(p.buffer ?? p, p.byteOffset ?? 0, p.byteLength ?? p.length))))
  let info = ''
  if (out.main.ext === 'mp4' || out.main.ext === 'm4a') {
    const { readFileSync } = await import('node:fs')
    info = JSON.stringify(describeFmp4(new Uint8Array(readFileSync(file))))
  }
  console.log(`${name}: ${out.main.ext} ${bytes} bytes, partial=${out.partial}, extras=${out.extras.length}, ${Date.now() - t0}ms ${info}`)
  return { file, out }
}

unitTests()
if (process.env.SKIP_NETWORK) process.exit(0)

const cases = [
  ['hls-ts-muxed', { type: 'hls', url: 'https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8', audioOnly: false }],
  ['hls-ts-audio', { type: 'hls', url: 'https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8', audioOnly: true }],
  ['hls-fmp4-separate-audio', { type: 'hls', url: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/v2/prog_index.m3u8', audioUrl: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/a1/prog_index.m3u8', audioOnly: false }],
  ['hls-aes128', { type: 'hls', url: 'https://playertest.longtailvideo.com/adaptive/oceans_aes/oceans_aes-audio=65000-video=236000.m3u8', audioOnly: false }],
  ['dash-template', { type: 'dash', url: 'https://dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd', videoRepId: 'bbb_30fps_640x360_800k', audioRepId: 'bbb_a64k', audioOnly: false }],
]
const only = process.env.ONLY
for (const [name, plan] of cases) {
  if (only && !name.includes(only)) continue
  try {
    await engineCase(name, plan)
  } catch (e) {
    console.log(`${name}: FAILED ${e.stack || e}`)
    process.exitCode = 1
  }
}
