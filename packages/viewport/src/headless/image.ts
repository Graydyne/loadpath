/** 8-bit sRGB colour, components 0–255. */
export type Rgb8 = readonly [number, number, number]

export const hex = (s: string): Rgb8 => {
  const n = Number.parseInt(s.replace("#", ""), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export const mix = (a: Rgb8, b: Rgb8, t: number): Rgb8 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

/** Opaque RGB raster, 3 bytes per pixel, top row first. */
export class RgbImage {
  readonly data: Uint8ClampedArray
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 3)
  }

  /** Alpha-blend `c` over pixel (x, y); silently ignores pixels outside the image. */
  blend(x: number, y: number, c: Rgb8, alpha: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || alpha <= 0) return
    const i = (y * this.width + x) * 3
    const d = this.data
    const a = alpha >= 1 ? 1 : alpha
    d[i] = (d[i] ?? 0) + (c[0] - (d[i] ?? 0)) * a
    d[i + 1] = (d[i + 1] ?? 0) + (c[1] - (d[i + 1] ?? 0)) * a
    d[i + 2] = (d[i + 2] ?? 0) + (c[2] - (d[i + 2] ?? 0)) * a
  }

  /** Box-filter downsample by an integer factor (supersampling resolve). */
  downsample(f: number): RgbImage {
    const w = Math.floor(this.width / f)
    const h = Math.floor(this.height / f)
    const out = new RgbImage(w, h)
    const s = this.data
    const d = out.data
    const inv = 1 / (f * f)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0
        let g = 0
        let b = 0
        for (let sy = 0; sy < f; sy++) {
          let i = ((y * f + sy) * this.width + x * f) * 3
          for (let sx = 0; sx < f; sx++, i += 3) {
            r += s[i] ?? 0
            g += s[i + 1] ?? 0
            b += s[i + 2] ?? 0
          }
        }
        const o = (y * w + x) * 3
        d[o] = r * inv + 0.5
        d[o + 1] = g * inv + 0.5
        d[o + 2] = b * inv + 0.5
      }
    }
    return out
  }
}

export type Point = readonly [number, number]

const SUB = 4
const SUB_OFFSETS = Array.from({ length: SUB }, (_, i) => (i + 0.5) / SUB)

/**
 * Fill a convex polygon (either winding) with 4×4 supersampled coverage.
 * Used for every overlay shape: arrows, markers, leader lines, swatches.
 */
export function fillConvex(img: RgbImage, pts: readonly Point[], c: Rgb8, alpha = 1): void {
  const n = pts.length
  if (n < 3) return
  let area = 0
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < n; i++) {
    const p = pts[i] ?? [0, 0]
    const q = pts[(i + 1) % n] ?? [0, 0]
    area += p[0] * q[1] - q[0] * p[1]
    minX = Math.min(minX, p[0])
    minY = Math.min(minY, p[1])
    maxX = Math.max(maxX, p[0])
    maxY = Math.max(maxY, p[1])
  }
  if (area === 0) return
  const sign = area > 0 ? 1 : -1
  const x0 = Math.max(0, Math.floor(minX))
  const y0 = Math.max(0, Math.floor(minY))
  const x1 = Math.min(img.width - 1, Math.ceil(maxX))
  const y1 = Math.min(img.height - 1, Math.ceil(maxY))
  const inside = (x: number, y: number) => {
    for (let i = 0; i < n; i++) {
      const p = pts[i] ?? [0, 0]
      const q = pts[(i + 1) % n] ?? [0, 0]
      if (((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) * sign < 0) return false
    }
    return true
  }
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let hits = 0
      for (const oy of SUB_OFFSETS) for (const ox of SUB_OFFSETS) if (inside(x + ox, y + oy)) hits++
      if (hits) img.blend(x, y, c, (alpha * hits) / (SUB * SUB))
    }
  }
}

export function fillRect(
  img: RgbImage,
  x: number,
  y: number,
  w: number,
  h: number,
  c: Rgb8,
  alpha = 1,
) {
  fillConvex(
    img,
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ],
    c,
    alpha,
  )
}

/** A line segment of the given width, drawn as a quad. */
export function strokeLine(img: RgbImage, a: Point, b: Point, width: number, c: Rgb8, alpha = 1) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len = Math.hypot(dx, dy)
  if (len === 0) return
  const nx = (-dy / len) * (width / 2)
  const ny = (dx / len) * (width / 2)
  fillConvex(
    img,
    [
      [a[0] + nx, a[1] + ny],
      [b[0] + nx, b[1] + ny],
      [b[0] - nx, b[1] - ny],
      [a[0] - nx, a[1] - ny],
    ],
    c,
    alpha,
  )
}

export function circlePoints(cx: number, cy: number, r: number, segments = 20): Point[] {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as const
  })
}

/** Rounded rectangle approximated as a convex polygon. */
export function roundRectPoints(x: number, y: number, w: number, h: number, r: number): Point[] {
  const pts: Point[] = []
  const corners: [number, number, number][] = [
    [x + w - r, y + r, -Math.PI / 2],
    [x + w - r, y + h - r, 0],
    [x + r, y + h - r, Math.PI / 2],
    [x + r, y + r, Math.PI],
  ]
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= 4; i++) {
      const a = start + (i / 4) * (Math.PI / 2)
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r])
    }
  }
  return pts
}
