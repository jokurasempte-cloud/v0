// Generates the extension's PNG icons (color + grey) without external dependencies.
import { deflateSync } from 'node:zlib'
import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons')
mkdirSync(OUT, { recursive: true })

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  const cx = Math.min(Math.max(x, x0 + r), x1 - r)
  const cy = Math.min(Math.max(y, y0 + r), y1 - r)
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r
}

function inTriangle(px, py, [ax, ay], [bx, by], [cx, cy]) {
  const s = (p1x, p1y, p2x, p2y, p3x, p3y) => (p1x - p3x) * (p2y - p3y) - (p2x - p3x) * (p1y - p3y)
  const d1 = s(px, py, ax, ay, bx, by)
  const d2 = s(px, py, bx, by, cx, cy)
  const d3 = s(px, py, cx, cy, ax, ay)
  const neg = d1 < 0 || d2 < 0 || d3 < 0
  const pos = d1 > 0 || d2 > 0 || d3 > 0
  return !(neg && pos)
}

function glyph(x, y) {
  if (inRoundRect(x, y, 0.42, 0.18, 0.58, 0.56, 0.03)) return true
  if (inTriangle(x, y, [0.22, 0.48], [0.78, 0.48], [0.5, 0.76])) return true
  return inRoundRect(x, y, 0.24, 0.8, 0.76, 0.88, 0.04)
}

function render(size, bg) {
  const ss = 4
  const buf = Buffer.alloc(size * size * 4)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let bgHits = 0
      let fgHits = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) / size
          const y = (py + (sy + 0.5) / ss) / size
          if (!inRoundRect(x, y, 0.04, 0.04, 0.96, 0.96, 0.22)) continue
          if (glyph(x, y)) fgHits++
          else bgHits++
        }
      }
      const total = ss * ss
      const a = (bgHits + fgHits) / total
      const i = (py * size + px) * 4
      if (!a) continue
      const f = fgHits / (bgHits + fgHits)
      buf[i] = Math.round(bg[0] * (1 - f) + 255 * f)
      buf[i + 1] = Math.round(bg[1] * (1 - f) + 255 * f)
      buf[i + 2] = Math.round(bg[2] * (1 - f) + 255 * f)
      buf[i + 3] = Math.round(a * 255)
    }
  }
  return buf
}

for (const size of [16, 32, 48, 128]) {
  writeFileSync(path.join(OUT, `icon-${size}.png`), png(size, render(size, [15, 118, 110])))
  writeFileSync(path.join(OUT, `icon-grey-${size}.png`), png(size, render(size, [113, 113, 122])))
}
console.log('icons written to', OUT)
