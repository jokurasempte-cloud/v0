// Fragmented MP4 (ISO BMFF) helpers: merge separate video/audio fMP4 streams into
// one file, or keep only selected tracks. Works on fMP4 from DASH, HLS (EXT-X-MAP)
// and mux.js transmuxed output.

const enc = new TextEncoder()

function typeAt(u8, p) {
  return String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3])
}

export function readBoxes(u8, start = 0, end = u8.length) {
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  const boxes = []
  let p = start
  while (p + 8 <= end) {
    let size = view.getUint32(p)
    const type = typeAt(u8, p + 4)
    let header = 8
    if (size === 1) {
      if (p + 16 > end) break
      size = Number(view.getBigUint64(p + 8))
      header = 16
    } else if (size === 0) {
      size = end - p
    }
    if (size < header) break
    if (p + size > end) size = end - p
    boxes.push({ type, start: p, end: p + size, header })
    p += size
  }
  return boxes
}

function find(u8, box, type) {
  return readBoxes(u8, box.start + box.header, box.end).find((b) => b.type === type) || null
}

function findAll(u8, box, type) {
  return readBoxes(u8, box.start + box.header, box.end).filter((b) => b.type === type)
}

function makeBox(type, ...payloads) {
  let size = 8
  for (const p of payloads) size += p.byteLength
  const out = new Uint8Array(size)
  new DataView(out.buffer).setUint32(0, size)
  out.set(enc.encode(type), 4)
  let o = 8
  for (const p of payloads) {
    out.set(p, o)
    o += p.byteLength
  }
  return out
}

function handlerOf(u8, trak) {
  const mdia = find(u8, trak, 'mdia')
  const hdlr = mdia && find(u8, mdia, 'hdlr')
  return hdlr ? typeAt(u8, hdlr.start + hdlr.header + 8) : ''
}

function timescaleOf(u8, trak) {
  const mdia = find(u8, trak, 'mdia')
  const mdhd = mdia && find(u8, mdia, 'mdhd')
  if (!mdhd) return 1
  const view = new DataView(u8.buffer, u8.byteOffset)
  const p = mdhd.start + mdhd.header
  return view.getUint32(p + (u8[p] === 1 ? 20 : 12)) || 1
}

function trackIdOfTrak(u8, trak) {
  const tkhd = find(u8, trak, 'tkhd')
  const view = new DataView(u8.buffer, u8.byteOffset)
  const p = tkhd.start + tkhd.header
  return view.getUint32(p + (u8[p] === 1 ? 20 : 12))
}

function trunDuration(u8, view, trun, defaultDuration) {
  const p = trun.start + trun.header
  const flags = (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]
  const count = view.getUint32(p + 4)
  if (!(flags & 0x100)) return count * defaultDuration
  let o = p + 8
  if (flags & 0x1) o += 4
  if (flags & 0x4) o += 4
  const stride = 4 + (flags & 0x200 ? 4 : 0) + (flags & 0x400 ? 4 : 0) + (flags & 0x800 ? 4 : 0)
  let total = 0
  for (let i = 0; i < count && o + 4 <= trun.end; i++, o += stride) total += view.getUint32(o)
  return total
}

function setDuration(bytes, box, offsetV0, offsetV1, value) {
  const view = new DataView(bytes.buffer, bytes.byteOffset)
  const p = box.start + box.header
  if (bytes[p] === 1) view.setBigUint64(p + offsetV1, BigInt(Math.round(value)))
  else view.setUint32(p + offsetV0, Math.min(0xffffffff, Math.round(value)))
}

export function parseFmp4(u8) {
  const top = readBoxes(u8)
  const ftyp = top.find((b) => b.type === 'ftyp')
  const moovBox = top.find((b) => b.type === 'moov')
  if (!moovBox) throw new Error('No moov box')
  const view = new DataView(u8.buffer, u8.byteOffset)
  const mvhd = find(u8, moovBox, 'mvhd')
  const traks = findAll(u8, moovBox, 'trak').map((t) => ({
    box: t,
    id: trackIdOfTrak(u8, t),
    handler: handlerOf(u8, t),
    timescale: timescaleOf(u8, t),
  }))
  const mvex = find(u8, moovBox, 'mvex')
  const trex = mvex
    ? findAll(u8, mvex, 'trex').map((b) => ({ box: b, id: view.getUint32(b.start + b.header + 4) }))
    : []
  const fragments = []
  let current = null
  for (const b of top) {
    if (b.type === 'moof') {
      current = { start: b.start, end: b.end, moof: b }
      fragments.push(current)
    } else if (b.type === 'mdat' && current && b.start === current.end) {
      current.end = b.end
    } else {
      current = null
    }
  }
  for (const f of fragments) {
    const traf = find(u8, f.moof, 'traf')
    f.trackId = 0
    f.decodeTime = 0
    f.duration = 0
    if (traf) {
      const tfhd = find(u8, traf, 'tfhd')
      let defaultDuration = 0
      if (tfhd) {
        const p = tfhd.start + tfhd.header
        f.trackId = view.getUint32(p + 4)
        const flags = (u8[p + 1] << 16) | (u8[p + 2] << 8) | u8[p + 3]
        let o = p + 8
        if (flags & 0x1) o += 8
        if (flags & 0x2) o += 4
        if (flags & 0x8) defaultDuration = view.getUint32(o)
      }
      if (!defaultDuration) {
        const tx = trex.find((t) => t.id === f.trackId)
        if (tx) defaultDuration = view.getUint32(tx.box.start + tx.box.header + 12)
      }
      const tfdt = find(u8, traf, 'tfdt')
      if (tfdt) {
        const p = tfdt.start + tfdt.header
        f.decodeTime = u8[p] === 1 ? Number(view.getBigUint64(p + 4)) : view.getUint32(p + 4)
      }
      for (const trun of findAll(u8, traf, 'trun')) f.duration += trunDuration(u8, view, trun, defaultDuration)
    }
  }
  return { u8, ftyp, moov: moovBox, mvhd, traks, trex, fragments, fragmented: fragments.length > 0 }
}

export function isFragmentedMp4(u8) {
  try {
    const top = readBoxes(u8)
    return top.some((b) => b.type === 'moov') && top.some((b) => b.type === 'moof')
  } catch {
    return false
  }
}

function rewriteTrakId(bytes, newId) {
  const copy = bytes.slice()
  const trak = { start: 0, end: copy.length, header: 8 }
  const tkhd = find(copy, trak, 'tkhd')
  const p = tkhd.start + tkhd.header
  new DataView(copy.buffer).setUint32(p + (copy[p] === 1 ? 20 : 12), newId)
  return copy
}

function defaultTrex(id) {
  const payload = new Uint8Array(24)
  const v = new DataView(payload.buffer)
  v.setUint32(4, id)
  v.setUint32(8, 1)
  return makeBox('trex', payload)
}

function rewriteFragment(src, frag, idMap, seq, newStart) {
  const bytes = src.slice(frag.start, frag.end)
  const view = new DataView(bytes.buffer)
  const moof = { start: 0, end: frag.moof.end - frag.start, header: frag.moof.header }
  const mfhd = find(bytes, moof, 'mfhd')
  if (mfhd) view.setUint32(mfhd.start + mfhd.header + 4, seq)
  for (const traf of findAll(bytes, moof, 'traf')) {
    const tfhd = find(bytes, traf, 'tfhd')
    if (!tfhd) continue
    const p = tfhd.start + tfhd.header
    const oldId = view.getUint32(p + 4)
    if (idMap.has(oldId)) view.setUint32(p + 4, idMap.get(oldId))
    const flags = (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]
    if (flags & 0x1) {
      const oldBase = Number(view.getBigUint64(p + 8))
      view.setBigUint64(p + 8, BigInt(newStart + (oldBase - frag.start)))
    }
  }
  return bytes
}

/**
 * Merge several fMP4 inputs into one fragmented MP4.
 * @param {Uint8Array[]} inputs
 * @param {{ keep?: string[] }} options keep: handler types to keep, e.g. ['soun']
 * @returns {Uint8Array[]} parts for a Blob
 */
export function mergeFmp4(inputs, options = {}) {
  const parsed = inputs.map((u8) => parseFmp4(u8))
  const keep = options.keep
  const tracks = []
  let nextId = 1
  for (const input of parsed) {
    input.idMap = new Map()
    for (const t of input.traks) {
      if (keep && !keep.includes(t.handler)) continue
      const newId = nextId++
      input.idMap.set(t.id, newId)
      tracks.push({ input, trak: t, newId })
    }
  }
  if (!tracks.length) throw new Error('No matching tracks')

  const base = tracks.find((t) => t.trak.handler === 'vide')?.input || tracks[0].input
  const ftyp = base.ftyp ? base.u8.slice(base.ftyp.start, base.ftyp.end) : makeBox('ftyp', enc.encode('isom'), new Uint8Array([0, 0, 2, 0]), enc.encode('isomiso6mp41'))
  const mvhd = base.u8.slice(base.mvhd.start, base.mvhd.end)
  new DataView(mvhd.buffer).setUint32(mvhd.length - 4, nextId)

  const mvView = new DataView(mvhd.buffer)
  const movieTimescale = mvView.getUint32(8 + (mvhd[8] === 1 ? 20 : 12)) || 1000
  let movieSeconds = 0
  const trakBytes = tracks.map((t) => {
    const b = rewriteTrakId(t.input.u8.slice(t.trak.box.start, t.trak.box.end), t.newId)
    let start = Infinity
    let end = 0
    for (const f of t.input.fragments) {
      if (f.trackId !== t.trak.id) continue
      start = Math.min(start, f.decodeTime)
      end = Math.max(end, f.decodeTime + f.duration)
    }
    const units = end > start ? end - start : 0
    const seconds = units / t.trak.timescale
    movieSeconds = Math.max(movieSeconds, seconds)
    const trakBox = { start: 0, end: b.length, header: 8 }
    const tkhd = find(b, trakBox, 'tkhd')
    if (tkhd) setDuration(b, tkhd, 20, 28, seconds * movieTimescale)
    const mdia = find(b, trakBox, 'mdia')
    const mdhd = mdia && find(b, mdia, 'mdhd')
    if (mdhd) setDuration(b, mdhd, 16, 24, units)
    return b
  })
  setDuration(mvhd, { start: 0, header: 8 }, 16, 24, movieSeconds * movieTimescale)
  const mehdPayload = new Uint8Array(8)
  new DataView(mehdPayload.buffer).setUint32(4, Math.min(0xffffffff, Math.round(movieSeconds * movieTimescale)))
  const mehd = makeBox('mehd', mehdPayload)
  const trexBytes = tracks.map((t) => {
    const src = t.input.trex.find((x) => x.id === t.trak.id)
    if (!src) return defaultTrex(t.newId)
    const b = t.input.u8.slice(src.box.start, src.box.end)
    new DataView(b.buffer).setUint32(src.box.header + 4, t.newId)
    return b
  })
  const moov = makeBox('moov', mvhd, ...trakBytes, makeBox('mvex', mehd, ...trexBytes))

  const frags = []
  for (const input of parsed) {
    for (const f of input.fragments) {
      if (!input.idMap.has(f.trackId)) continue
      const trak = input.traks.find((t) => t.id === f.trackId)
      frags.push({ input, f, time: f.decodeTime / (trak?.timescale || 1), video: trak?.handler === 'vide' })
    }
  }
  frags.sort((a, b) => a.time - b.time || (a.video === b.video ? 0 : a.video ? -1 : 1))

  const parts = [ftyp, moov]
  let offset = ftyp.length + moov.length
  let seq = 1
  for (const x of frags) {
    const bytes = rewriteFragment(x.input.u8, x.f, x.input.idMap, seq++, offset)
    parts.push(bytes)
    offset += bytes.length
  }
  return parts
}

export function describeFmp4(u8) {
  const p = parseFmp4(u8)
  return { tracks: p.traks.map((t) => ({ id: t.id, handler: t.handler, timescale: t.timescale })), fragments: p.fragments.length }
}
