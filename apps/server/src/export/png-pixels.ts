import { inflateSync } from "node:zlib"

/*
 * The pixels of an 8-bit truecolour PNG, as the headless renderer writes them: an animation's
 * frames are drawn by the same renderer as results.render, then read back here for the GIF.
 */

export interface Pixels {
  readonly width: number
  readonly height: number
  /** RGB, 3 bytes per pixel, top row first. */
  readonly rgb: Uint8Array
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

export function pngPixels(png: Uint8Array): Pixels {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  let width = 0
  let height = 0
  const idat: Uint8Array[] = []
  for (let o = 8; o < png.length;) {
    const length = view.getUint32(o)
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8))
    const data = png.subarray(o + 8, o + 8 + length)
    if (type === "IHDR") {
      width = view.getUint32(o + 8)
      height = view.getUint32(o + 12)
      if (data[8] !== 8 || data[9] !== 2 || data[12] !== 0)
        throw new Error("Only 8-bit truecolour, non-interlaced PNGs are read.")
    } else if (type === "IDAT") idat.push(data)
    o += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * 3
  const rgb = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] ?? 0
    const src = y * (stride + 1) + 1
    const row = y * stride
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i] ?? 0
      const a = i >= 3 ? (rgb[row + i - 3] ?? 0) : 0
      const b = y > 0 ? (rgb[row - stride + i] ?? 0) : 0
      const c = i >= 3 && y > 0 ? (rgb[row - stride + i - 3] ?? 0) : 0
      const p =
        filter === 0
          ? 0
          : filter === 1
            ? a
            : filter === 2
              ? b
              : filter === 3
                ? (a + b) >> 1
                : paeth(a, b, c)
      rgb[row + i] = (x + p) & 0xff
    }
  }
  return { width, height, rgb }
}
