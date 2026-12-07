import type { Pixels } from "./png-pixels.ts"

/*
 * An animated GIF89a: one 256-colour palette for every frame (median cut over all of them), LZW
 * coded, looping forever (the NETSCAPE2.0 extension). Pure TypeScript.
 */

type Box = { readonly colors: number[] }

/** 15-bit colour (5 bits each) of the pixel at byte `i`. */
const key15 = (rgb: Uint8Array, i: number): number =>
  (((rgb[i] ?? 0) >> 3) << 10) | (((rgb[i + 1] ?? 0) >> 3) << 5) | ((rgb[i + 2] ?? 0) >> 3)

const channel = (k: number, c: 0 | 1 | 2): number => (k >> (10 - 5 * c)) & 31

/** Median cut over the frames' 15-bit histogram: up to 256 palette colours, RGB. */
function palette(frames: readonly Pixels[]): Uint8Array {
  const counts = new Uint32Array(1 << 15)
  for (const f of frames)
    for (let i = 0; i < f.rgb.length; i += 3) {
      const k = key15(f.rgb, i)
      counts[k] = (counts[k] ?? 0) + 1
    }
  const used: number[] = []
  counts.forEach((n, k) => {
    if (n > 0) used.push(k)
  })
  let boxes: Box[] = [{ colors: used }]
  const spread = (b: Box, c: 0 | 1 | 2) => {
    let lo = 31
    let hi = 0
    for (const k of b.colors) {
      const v = channel(k, c)
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    return hi - lo
  }
  while (boxes.length < 256) {
    // Split the box with the widest channel that has more than one colour.
    let best = -1
    let bestSpread = 0
    let bestChannel: 0 | 1 | 2 = 0
    boxes.forEach((b, i) => {
      if (b.colors.length < 2) return
      for (const c of [0, 1, 2] as const) {
        const s = spread(b, c)
        if (s > bestSpread) [best, bestSpread, bestChannel] = [i, s, c]
      }
    })
    if (best < 0) break
    const box = boxes[best] ?? { colors: [] }
    const sorted = box.colors.toSorted((a, b) => channel(a, bestChannel) - channel(b, bestChannel))
    // Split at the weighted median, so busy colours get boxes of their own.
    const total = sorted.reduce((n, k) => n + (counts[k] ?? 0), 0)
    let acc = 0
    let cut = 1
    for (; cut < sorted.length - 1; cut++) {
      acc += counts[sorted[cut - 1] ?? 0] ?? 0
      if (acc >= total / 2) break
    }
    boxes = [
      ...boxes.slice(0, best),
      { colors: sorted.slice(0, cut) },
      { colors: sorted.slice(cut) },
      ...boxes.slice(best + 1),
    ]
  }
  const out = new Uint8Array(256 * 3)
  boxes.forEach((b, i) => {
    let n = 0
    const sum = [0, 0, 0]
    for (const k of b.colors) {
      const w = counts[k] ?? 0
      n += w
      for (const c of [0, 1, 2] as const) sum[c] = (sum[c] ?? 0) + (channel(k, c) * 8 + 4) * w
    }
    for (const c of [0, 1, 2] as const) out[i * 3 + c] = n === 0 ? 0 : Math.round((sum[c] ?? 0) / n)
  })
  return out
}

/** Each frame's pixels as palette indices: nearest colour, cached per 15-bit colour. */
function indexed(frame: Pixels, pal: Uint8Array): Uint8Array {
  const cache = new Int16Array(1 << 15).fill(-1)
  const out = new Uint8Array(frame.width * frame.height)
  for (let p = 0, i = 0; p < out.length; p++, i += 3) {
    const k = key15(frame.rgb, i)
    let hit = cache[k] ?? -1
    if (hit < 0) {
      const r = channel(k, 0) * 8 + 4
      const g = channel(k, 1) * 8 + 4
      const b = channel(k, 2) * 8 + 4
      let bestD = Infinity
      for (let j = 0; j < 256; j++) {
        const dr = (pal[j * 3] ?? 0) - r
        const dg = (pal[j * 3 + 1] ?? 0) - g
        const db = (pal[j * 3 + 2] ?? 0) - b
        const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
        if (d < bestD) [hit, bestD] = [j, d]
      }
      cache[k] = hit
    }
    out[p] = hit
  }
  return out
}

/** GIF's variable-width LZW, 8-bit pixels, codes packed least significant bit first. */
function lzw(pixels: Uint8Array): Uint8Array {
  const CLEAR = 256
  const END = 257
  const bytes: number[] = []
  let bits = 0
  let nbits = 0
  let size = 9
  const put = (code: number) => {
    bits |= code << nbits
    nbits += size
    while (nbits >= 8) {
      bytes.push(bits & 0xff)
      bits >>>= 8
      nbits -= 8
    }
  }
  let table = new Map<number, number>()
  let next = 258
  put(CLEAR)
  let prefix = pixels[0] ?? 0
  for (let i = 1; i < pixels.length; i++) {
    const c = pixels[i] ?? 0
    const key = (prefix << 8) | c
    const hit = table.get(key)
    if (hit !== undefined) {
      prefix = hit
      continue
    }
    put(prefix)
    if (next < 4096) {
      table.set(key, next)
      // The decoder widens a step after the encoder adds the code that needs it.
      if (next === 1 << size && size < 12) size += 1
      next += 1
    } else {
      put(CLEAR)
      table = new Map()
      next = 258
      size = 9
    }
    prefix = c
  }
  put(prefix)
  put(END)
  if (nbits > 0) bytes.push(bits & 0xff)
  return Uint8Array.from(bytes)
}

const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff]

/** An animated GIF of the frames (all the same size), each shown `delayCs` hundredths of a second. */
export function encodeGif(frames: readonly Pixels[], delayCs: number): Uint8Array {
  const first = frames[0]
  if (first === undefined) throw new Error("A GIF needs at least one frame.")
  const pal = palette(frames)
  const parts: number[][] = [
    [...new TextEncoder().encode("GIF89a"), ...u16(first.width), ...u16(first.height), 0xf7, 0, 0],
    [...pal],
    // Loop forever.
    [0x21, 0xff, 0x0b, ...new TextEncoder().encode("NETSCAPE2.0"), 3, 1, 0, 0, 0],
  ]
  const chunks: Uint8Array[] = parts.map((p) => Uint8Array.from(p))
  for (const f of frames) {
    chunks.push(
      // Graphic control (keep the frame, delay), then the image descriptor and LZW code size.
      Uint8Array.from([
        0x21,
        0xf9,
        4,
        0x04,
        ...u16(delayCs),
        0,
        0,
        0x2c,
        0,
        0,
        0,
        0,
        ...u16(f.width),
        ...u16(f.height),
        0,
        8,
      ]),
    )
    const data = lzw(indexed(f, pal))
    const blocks = new Uint8Array(data.length + Math.ceil(data.length / 255) + 1)
    let o = 0
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i)
      blocks[o++] = n
      blocks.set(data.subarray(i, i + n), o)
      o += n
    }
    blocks[o] = 0
    chunks.push(blocks)
  }
  chunks.push(Uint8Array.of(0x3b))
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
