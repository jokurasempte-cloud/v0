// Bundles YouTube.js (npm "youtubei.js", MIT, LuanRT) into one minified browser ES module:
// extension/vendor/youtubei.min.js + vendor/youtubei.LICENSE.
// Usage: node tools/build-youtubei.mjs [node_modules dir]   (default: /tmp/ytjs/node_modules)
// Setup:  mkdir -p /tmp/ytjs && cd /tmp/ytjs && npm i youtubei.js@18.3.0 esbuild
import { copyFileSync, writeFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const modules = process.argv[2] || '/tmp/ytjs/node_modules'
const require = createRequire(path.join(modules, 'noop.js'))
const esbuild = require('esbuild')
const pkg = require('youtubei.js/package.json')
const vendor = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'vendor')
const out = path.join(vendor, 'youtubei.min.js')
const entry = path.join(modules, '.mh-youtubei-entry.mjs')

writeFileSync(entry, "export { Innertube, Platform, Player, UniversalCache, Log } from 'youtubei.js/web'\n")
await esbuild.build({
  entryPoints: [entry],
  absWorkingDir: modules,
  nodePaths: [modules],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome116',
  minify: true,
  legalComments: 'none',
  banner: { js: `/*! YouTube.js ${pkg.version} (youtubei.js) | MIT License | https://github.com/LuanRT/YouTube.js | see youtubei.LICENSE */` },
  outfile: out,
})
copyFileSync(path.join(modules, 'youtubei.js', 'LICENSE'), path.join(vendor, 'youtubei.LICENSE'))
console.log(`youtubei.js ${pkg.version} -> ${out} (${(statSync(out).size / 1024).toFixed(0)} KB)`)
