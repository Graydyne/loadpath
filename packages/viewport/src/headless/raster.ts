import { isHatched } from "../fields"
import { ABOVE_T } from "../plot"
import type { Projection } from "./camera"
import type { Rgb8, RgbImage } from "./image"
import type { PreparedMesh } from "./mesh"

/** Colour + depth target. Depth is camera-space distance toward the viewer; −Infinity is empty. */
export interface Target {
  readonly color: RgbImage
  readonly depth: Float32Array
  /** CAD face id of the frontmost triangle per pixel, −1 where empty (needs faceIds). */
  readonly face: Int32Array
}

export const createTarget = (color: RgbImage): Target => ({
  color,
  depth: new Float32Array(color.width * color.height).fill(-Infinity),
  face: new Int32Array(color.width * color.height).fill(-1),
})

export interface SurfaceStyle {
  /** Per-vertex colour bar coordinate from the plot model (0 blue, 1 red, above ABOVE_T grey). */
  readonly t: Float32Array | undefined
  /** RGBA lookup table (`colormapTable`), 4 bytes per entry, covering t ∈ [0, 1]. */
  readonly lut: Uint8Array
  readonly above: Rgb8
  readonly base: Rgb8
  readonly highlight: Rgb8
  /** Per-triangle flag: 1 when the triangle belongs to a highlighted face. */
  readonly highlighted: Uint8Array | undefined
  /** Per-vertex flag: 1 inside an excluded singular region, drawn as grey stripes. */
  readonly excluded: Uint8Array | undefined
  /** Stripe colour at a pixel, for excluded regions. */
  readonly hatch: (x: number, y: number) => Rgb8
  /** An isolate view: every fragment outside the excluded regions mixed this far toward `toward`. */
  readonly dim?: { readonly toward: Rgb8; readonly amount: number }
  readonly ambient: number
  readonly diffuse: number
  readonly specular: number
}

const CREASE_COS = Math.cos((30 * Math.PI) / 180)

/** Project every vertex once. Returns x, y, depth per vertex. */
export function projectVertices(mesh: PreparedMesh, p: Projection): Float32Array {
  const out = new Float32Array(mesh.vertexCount * 3)
  const { right: r, up: u, toward: t } = p.basis
  const pos = mesh.positions
  for (let i = 0; i < mesh.vertexCount; i++) {
    const x = pos[i * 3] ?? 0
    const y = pos[i * 3 + 1] ?? 0
    const z = pos[i * 3 + 2] ?? 0
    out[i * 3] = p.offsetX + (x * r[0] + y * r[1] + z * r[2]) * p.scale
    out[i * 3 + 1] = p.offsetY - (x * u[0] + y * u[1] + z * u[2]) * p.scale
    out[i * 3 + 2] = x * t[0] + y * t[1] + z * t[2]
  }
  return out
}

/**
 * Z-buffered triangle rasterisation with Gouraud interpolation of the scalar (looked up per
 * pixel, so contour bands stay sharp) and of Lambert + Blinn lighting computed per corner.
 */
export function rasterSurface(
  target: Target,
  mesh: PreparedMesh,
  screen: Float32Array,
  p: Projection,
  s: SurfaceStyle,
  faceIds: Uint32Array | undefined,
) {
  const { width: W, height: H } = target.color
  const color = target.color.data
  const depth = target.depth
  const faceBuffer = target.face
  const { toward: T, up: U, right: R } = p.basis
  // Key light from the upper left, slightly in front; headlight fill.
  let lx = T[0] * 0.75 + U[0] * 0.55 - R[0] * 0.35
  let ly = T[1] * 0.75 + U[1] * 0.55 - R[1] * 0.35
  let lz = T[2] * 0.75 + U[2] * 0.55 - R[2] * 0.35
  const ll = Math.hypot(lx, ly, lz)
  lx /= ll
  ly /= ll
  lz /= ll
  let hx = lx + T[0]
  let hy = ly + T[1]
  let hz = lz + T[2]
  const hl = Math.hypot(hx, hy, hz)
  hx /= hl
  hy /= hl
  hz /= hl
  const { indices, faceNormals: fnA, cornerNormals: cnA } = mesh
  const tA = s.t
  const lut = s.lut
  const lutMax = lut.length / 4 - 1
  const shade = new Float32Array(3)
  const spec = new Float32Array(3)

  for (let tri = 0; tri < mesh.triangleCount; tri++) {
    const ia = indices[tri * 3] ?? 0
    const ib = indices[tri * 3 + 1] ?? 0
    const ic = indices[tri * 3 + 2] ?? 0
    const ax = screen[ia * 3] ?? 0
    const ay = screen[ia * 3 + 1] ?? 0
    const az = screen[ia * 3 + 2] ?? 0
    const bx = screen[ib * 3] ?? 0
    const by = screen[ib * 3 + 1] ?? 0
    const bz = screen[ib * 3 + 2] ?? 0
    const cx = screen[ic * 3] ?? 0
    const cy = screen[ic * 3 + 1] ?? 0
    const cz = screen[ic * 3 + 2] ?? 0
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    if (area === 0 || !Number.isFinite(area)) continue
    let minX = Math.floor(Math.min(ax, bx, cx))
    let maxX = Math.ceil(Math.max(ax, bx, cx))
    let minY = Math.floor(Math.min(ay, by, cy))
    let maxY = Math.ceil(Math.max(ay, by, cy))
    if (maxX < 0 || maxY < 0 || minX >= W || minY >= H) continue
    if (minX < 0) minX = 0
    if (minY < 0) minY = 0
    if (maxX > W - 1) maxX = W - 1
    if (maxY > H - 1) maxY = H - 1

    // Lighting per corner, two-sided: flip normals that face away from the viewer.
    const fx = fnA[tri * 3] ?? 0
    const fy = fnA[tri * 3 + 1] ?? 0
    const fz = fnA[tri * 3 + 2] ?? 0
    const flip = fx * T[0] + fy * T[1] + fz * T[2] < 0 ? -1 : 1
    for (let k = 0; k < 3; k++) {
      let nx = cnA[tri * 9 + k * 3] ?? 0
      let ny = cnA[tri * 9 + k * 3 + 1] ?? 0
      let nz = cnA[tri * 9 + k * 3 + 2] ?? 0
      const agree = nx * fx + ny * fy + nz * fz
      if (agree < CREASE_COS && agree > -CREASE_COS) {
        nx = fx
        ny = fy
        nz = fz
      } else if (agree <= -CREASE_COS) {
        nx = -nx
        ny = -ny
        nz = -nz
      }
      nx *= flip
      ny *= flip
      nz *= flip
      const d = Math.max(0, nx * lx + ny * ly + nz * lz)
      const f = Math.max(0, nx * T[0] + ny * T[1] + nz * T[2])
      const h = Math.max(0, nx * hx + ny * hy + nz * hz)
      const h2 = h * h
      const h4 = h2 * h2
      const h8 = h4 * h4
      shade[k] = s.ambient + s.diffuse * (0.7 * d + 0.3 * f)
      spec[k] = s.specular * h8 * h8 * h8 * 255
    }

    const ta = tA ? (tA[ia] ?? 0) : 0
    const tb = tA ? (tA[ib] ?? 0) : 0
    const tc = tA ? (tA[ic] ?? 0) : 0
    const ex = s.excluded
    const ea = ex ? (ex[ia] ?? 0) : 0
    const eb = ex ? (ex[ib] ?? 0) : 0
    const ec = ex ? (ex[ic] ?? 0) : 0
    const anyExcluded = ea + eb + ec > 0
    const hi = s.highlighted !== undefined && s.highlighted[tri] === 1
    const baseR = hi ? s.highlight[0] : s.base[0]
    const baseG = hi ? s.highlight[1] : s.base[1]
    const baseB = hi ? s.highlight[2] : s.base[2]

    const faceId = faceIds ? (faceIds[tri] ?? -1) : -1
    const inv = 1 / area
    const sa = shade[0] ?? 0
    const sb = shade[1] ?? 0
    const sc = shade[2] ?? 0
    const pa = spec[0] ?? 0
    const pb = spec[1] ?? 0
    const pc = spec[2] ?? 0
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5
        // Barycentric weights; accept either winding.
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv
        if (w0 < 0) continue
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv
        if (w1 < 0) continue
        const w2 = 1 - w0 - w1
        if (w2 < 0) continue
        const z = w0 * az + w1 * bz + w2 * cz
        const di = y * W + x
        if (z <= (depth[di] ?? Infinity)) continue
        depth[di] = z
        faceBuffer[di] = faceId
        const l = w0 * sa + w1 * sb + w2 * sc
        const sp = w0 * pa + w1 * pb + w2 * pc
        let r = baseR
        let g = baseG
        let b = baseB
        if (anyExcluded && isHatched(1 - (w0 * ea + w1 * eb + w2 * ec))) {
          ;[r, g, b] = s.hatch(x, y)
        } else if (tA && !hi) {
          const t = w0 * ta + w1 * tb + w2 * tc
          if (t > ABOVE_T) {
            r = s.above[0]
            g = s.above[1]
            b = s.above[2]
          } else {
            const li = Math.round((t < 0 ? 0 : t > 1 ? 1 : t) * lutMax) * 4
            r = lut[li] ?? 0
            g = lut[li + 1] ?? 0
            b = lut[li + 2] ?? 0
          }
          if (s.dim !== undefined) {
            const k = s.dim.amount
            r += (s.dim.toward[0] - r) * k
            g += (s.dim.toward[1] - g) * k
            b += (s.dim.toward[2] - b) * k
          }
        }
        const o = di * 3
        color[o] = r * l + sp
        color[o + 1] = g * l + sp
        color[o + 2] = b * l + sp
      }
    }
  }
}

/** Depth-tested feature edges, stamped `thickness` pixels wide. */
export function rasterEdges(
  target: Target,
  mesh: PreparedMesh,
  screen: Float32Array,
  c: Rgb8,
  alpha: number,
  bias: number,
  thickness: number,
) {
  const { width: W, height: H } = target.color
  const depth = target.depth
  const e = mesh.edges
  const half = (thickness - 1) / 2
  for (let i = 0; i + 1 < e.length; i += 2) {
    const a = e[i] ?? 0
    const b = e[i + 1] ?? 0
    const x0 = screen[a * 3] ?? 0
    const y0 = screen[a * 3 + 1] ?? 0
    const z0 = screen[a * 3 + 2] ?? 0
    const x1 = screen[b * 3] ?? 0
    const y1 = screen[b * 3 + 1] ?? 0
    const z1 = screen[b * 3 + 2] ?? 0
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 1.5))
    for (let s = 0; s <= steps; s++) {
      const f = s / steps
      const x = x0 + (x1 - x0) * f
      const y = y0 + (y1 - y0) * f
      const z = z0 + (z1 - z0) * f + bias
      const sx = Math.round(x - half - 0.5)
      const sy = Math.round(y - half - 0.5)
      for (let oy = 0; oy < thickness; oy++) {
        const yy = sy + oy
        if (yy < 0 || yy >= H) continue
        for (let ox = 0; ox < thickness; ox++) {
          const xx = sx + ox
          if (xx < 0 || xx >= W) continue
          const d = depth[yy * W + xx] ?? -Infinity
          if (d !== -Infinity && d > z) continue
          target.color.blend(xx, yy, c, alpha)
        }
      }
    }
  }
}

/**
 * Silhouette and occlusion outlines from depth discontinuities (second difference), which
 * works regardless of triangle winding. `threshold` is in depth units.
 */
export function rasterSilhouette(target: Target, c: Rgb8, alpha: number, threshold: number) {
  const { width: W, height: H } = target.color
  const d = target.depth
  const mark = new Uint8Array(W * H)
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x
      const z = d[i] ?? -Infinity
      if (z === -Infinity) continue
      const l = d[i - 1] ?? -Infinity
      const r = d[i + 1] ?? -Infinity
      const u = d[i - W] ?? -Infinity
      const b = d[i + W] ?? -Infinity
      if (l === -Infinity || r === -Infinity || u === -Infinity || b === -Infinity) {
        mark[i] = 1
        continue
      }
      // Only the nearer side of a jump is marked, so outlines stay one stamp wide.
      if (Math.abs(l + r - 2 * z) > threshold && (z - l > threshold || z - r > threshold))
        mark[i] = 1
      else if (Math.abs(u + b - 2 * z) > threshold && (z - u > threshold || z - b > threshold))
        mark[i] = 1
    }
  }
  for (let i = 0; i < mark.length; i++)
    if (mark[i]) target.color.blend(i % W, Math.floor(i / W), c, alpha)
}
