import type { FaceId, Vec3 } from "@loadpath/contracts"
import { FaceState } from "@loadpath/viewport/three"

/** The mesh the viewport draws: the CAD tessellation before a run, the solved skin after. */
export interface DrawnSurface {
  /** Distinct faces in first-seen order; triangles point into this list. */
  readonly faceIds: readonly FaceId[]
  readonly positions: Float32Array
  readonly normals?: Float32Array
  readonly indices: Uint32Array
  /** Index into `faceIds` per triangle. */
  readonly triangleFace: Uint32Array
}

/**
 * The server's packed form (one gmsh face tag per triangle, "f12" → 12) as a drawn surface. Tags
 * become face ids once here, so pickers and highlights speak the same FaceId as the snapshot.
 */
export function surfaceFromPacked(input: {
  readonly positions: Float32Array
  readonly normals?: Float32Array
  readonly indices: Uint32Array
  readonly faceTags: Uint32Array
}): DrawnSurface {
  const faceIds: FaceId[] = []
  const slot = new Map<number, number>()
  const triangleFace = new Uint32Array(input.faceTags.length)
  for (let t = 0; t < input.faceTags.length; t++) {
    const tag = input.faceTags[t] ?? 0
    let i = slot.get(tag)
    if (i === undefined) {
      i = faceIds.length
      slot.set(tag, i)
      faceIds.push(`f${tag}` as FaceId)
    }
    triangleFace[t] = i
  }
  return {
    faceIds,
    positions: input.positions,
    indices: input.indices,
    triangleFace,
    ...(input.normals === undefined ? {} : { normals: input.normals }),
  }
}

/**
 * Face outlines as two-point polylines: every triangle edge used once within its face is on the
 * face's boundary. These are the black feature edges SolidWorks users expect.
 */
export function faceOutlines(s: DrawnSurface): Float32Array[] {
  const out: Float32Array[] = []
  const p = (i: number, c: number) => s.positions[i * 3 + c] ?? 0
  // Vertices may be duplicated per face (the server packs faces separately), so key by position.
  const key = (i: number) =>
    `${Math.round(p(i, 0) * 1e4)},${Math.round(p(i, 1) * 1e4)},${Math.round(p(i, 2) * 1e4)}`
  const perFace = new Map<number, Map<string, [number, number, number]>>()
  for (let t = 0; t < s.triangleFace.length; t++) {
    const f = s.triangleFace[t] ?? 0
    let edges = perFace.get(f)
    if (!edges) {
      edges = new Map()
      perFace.set(f, edges)
    }
    for (let k = 0; k < 3; k++) {
      const a = s.indices[t * 3 + k] ?? 0
      const b = s.indices[t * 3 + ((k + 1) % 3)] ?? 0
      const ka = key(a)
      const kb = key(b)
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      const seen = edges.get(id)
      if (seen) seen[2] += 1
      else edges.set(id, [a, b, 1])
    }
  }
  for (const edges of perFace.values()) {
    for (const [a, b, n] of edges.values()) {
      if (n !== 1) continue
      out.push(new Float32Array([p(a, 0), p(a, 1), p(a, 2), p(b, 0), p(b, 1), p(b, 2)]))
    }
  }
  return out
}

export function bounds(positions: Float32Array): {
  min: Vec3
  max: Vec3
  center: Vec3
  radius: number
  diagonal: number
} {
  let x0 = Infinity
  let y0 = Infinity
  let z0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let z1 = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] ?? 0
    const y = positions[i + 1] ?? 0
    const z = positions[i + 2] ?? 0
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (z < z0) z0 = z
    if (x > x1) x1 = x
    if (y > y1) y1 = y
    if (z > z1) z1 = z
  }
  const diagonal = Math.hypot(x1 - x0, y1 - y0, z1 - z0) || 1
  return {
    min: [x0, y0, z0],
    max: [x1, y1, z1],
    center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
    radius: diagonal / 2,
    diagonal,
  }
}

/** Triangle indices per face id. */
export function trianglesByFace(s: DrawnSurface): Map<FaceId, number[]> {
  const out = new Map<FaceId, number[]>()
  for (let t = 0; t < s.triangleFace.length; t++) {
    const f = s.faceIds[s.triangleFace[t] ?? 0]
    if (f === undefined) continue
    const list = out.get(f)
    if (list) list.push(t)
    else out.set(f, [t])
  }
  return out
}

/** Area-weighted centroid of a set of faces (model coordinates). */
export function facesCentroid(
  s: DrawnSurface,
  byFace: Map<FaceId, number[]>,
  faces: readonly string[],
): Vec3 | null {
  let ax = 0
  let ay = 0
  let az = 0
  let area = 0
  const p = (i: number, c: number) => s.positions[i * 3 + c] ?? 0
  for (const f of faces) {
    for (const t of byFace.get(f as FaceId) ?? []) {
      const a = s.indices[t * 3] ?? 0
      const b = s.indices[t * 3 + 1] ?? 0
      const c = s.indices[t * 3 + 2] ?? 0
      const ux = p(b, 0) - p(a, 0)
      const uy = p(b, 1) - p(a, 1)
      const uz = p(b, 2) - p(a, 2)
      const vx = p(c, 0) - p(a, 0)
      const vy = p(c, 1) - p(a, 1)
      const vz = p(c, 2) - p(a, 2)
      const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
      ax += ((p(a, 0) + p(b, 0) + p(c, 0)) / 3) * w
      ay += ((p(a, 1) + p(b, 1) + p(c, 1)) / 3) * w
      az += ((p(a, 2) + p(b, 2) + p(c, 2)) / 3) * w
      area += w
    }
  }
  return area > 0 ? [ax / area, ay / area, az / area] : null
}

/** Model is Z-up; three.js and the view cube are Y-up. The model group is rotated −90° about X. */
export const MODEL_ROTATION: [number, number, number] = [-Math.PI / 2, 0, 0]
export const modelToWorld = (p: Vec3): Vec3 => [p[0], p[2], -p[1]]

/**
 * Model Z of the ground grid: under the lowest point of the shape as drawn. The deformed result
 * sags below the undeformed part, so the floor reads the displacement too (an animation runs from
 * undeformed to `deform`, so both ends count), and keeps a gap of half a percent of the part.
 */
export function floorBelow(
  positions: Float32Array,
  displacement: Float32Array | null,
  deform: number,
  diagonal: number,
): number {
  let low = Infinity
  for (let i = 2; i < positions.length; i += 3) {
    const z = positions[i] ?? 0
    const moved = z + deform * (displacement?.[i] ?? 0)
    low = Math.min(low, z, moved)
  }
  return (Number.isFinite(low) ? low : 0) - diagonal * 0.005
}

/** The face sets highlighting reads: the agent's focus, the pick or selection, preview, hover. */
export interface FaceSets {
  readonly agent: ReadonlySet<FaceId>
  readonly selected: ReadonlySet<FaceId>
  readonly preview: ReadonlySet<FaceId>
  readonly hover: FaceId | null
}

/**
 * The highlight state of each face. Over a result contour only the agent's focus shows: the
 * colour there is the answer, and a hover, preview or selection tint would repaint it.
 */
export function faceStateOf(sets: FaceSets, contour: boolean): (face: FaceId) => FaceState {
  return (f) => {
    if (sets.agent.has(f)) return FaceState.agent
    if (contour) return FaceState.none
    if (sets.selected.has(f)) return FaceState.selected
    if (sets.preview.has(f)) return FaceState.preview
    if (sets.hover === f) return FaceState.hover
    return FaceState.none
  }
}

/** Where a glyph sits and which way the face there points (unit vector, out of the material). */
export interface GlyphAnchor {
  readonly at: Vec3
  readonly normal: Vec3
}

type V = [number, number, number]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: Vec3): V => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Largest eigenvector of a symmetric 3×3 matrix (row-major), by power iteration. */
function principal(m: readonly number[], seed: V = [0.577, 0.577, 0.577]): V {
  let v = seed
  for (let k = 0; k < 64; k++) {
    const next: V = [
      (m[0] ?? 0) * v[0] + (m[1] ?? 0) * v[1] + (m[2] ?? 0) * v[2],
      (m[3] ?? 0) * v[0] + (m[4] ?? 0) * v[1] + (m[5] ?? 0) * v[2],
      (m[6] ?? 0) * v[0] + (m[7] ?? 0) * v[1] + (m[8] ?? 0) * v[2],
    ]
    if (Math.hypot(...next) < 1e-12) return v
    v = unit(next)
  }
  return v
}

/** Determinant of a 3×3 matrix (row-major). */
const det3 = (q: readonly number[]) =>
  (q[0] ?? 0) * ((q[4] ?? 0) * (q[8] ?? 0) - (q[5] ?? 0) * (q[7] ?? 0)) -
  (q[1] ?? 0) * ((q[3] ?? 0) * (q[8] ?? 0) - (q[5] ?? 0) * (q[6] ?? 0)) +
  (q[2] ?? 0) * ((q[3] ?? 0) * (q[7] ?? 0) - (q[4] ?? 0) * (q[6] ?? 0))

interface Sample {
  /** Triangle centroid, and its corners. */
  readonly p: V
  readonly corners: readonly V[]
  readonly n: V
  readonly area: number
}

function samplesOf(s: DrawnSurface, triangles: readonly number[]): Sample[] {
  const P = (i: number): V => [
    s.positions[i * 3] ?? 0,
    s.positions[i * 3 + 1] ?? 0,
    s.positions[i * 3 + 2] ?? 0,
  ]
  const N = (i: number): V => [
    s.normals?.[i * 3] ?? 0,
    s.normals?.[i * 3 + 1] ?? 0,
    s.normals?.[i * 3 + 2] ?? 0,
  ]
  return triangles.map((t) => {
    const [ia, ib, ic] = [0, 1, 2].map((k) => s.indices[t * 3 + k] ?? 0) as [number, number, number]
    const [a, b, c] = [P(ia), P(ib), P(ic)]
    const face = cross(
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    )
    const area = Math.hypot(...face) / 2
    const smooth = s.normals
      ? unit([0, 1, 2].map((k) => (N(ia)[k] ?? 0) + (N(ib)[k] ?? 0) + (N(ic)[k] ?? 0)) as V)
      : unit(face)
    return {
      p: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
      corners: [a, b, c],
      n: smooth,
      area,
    }
  })
}

/**
 * The cylinder a face lies on, or null when it is not one: its normals all lie in one plane (the
 * one across the axis) and spread round it. A hole's normals point at the axis, a boss's away.
 */
function cylinderOf(samples: readonly Sample[]) {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  let total = 0
  for (const { n, area } of samples) {
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++)
        m[r * 3 + c] = (m[r * 3 + c] ?? 0) + area * (n[r] ?? 0) * (n[c] ?? 0)
    total += area
  }
  if (total <= 0) return null
  const norm = m.map((x) => x / total)
  // Trace is 1: the eigenvalues share it. The axis is the direction no normal points along.
  const big = principal(norm)
  const l1 = dot(
    big,
    [0, 1, 2].map((r) =>
      dot([norm[r * 3] ?? 0, norm[r * 3 + 1] ?? 0, norm[r * 3 + 2] ?? 0], big),
    ) as V,
  )
  const shifted = norm.map((x, i) => (i % 4 === 0 ? 1 - x : -x))
  let axis = principal(shifted, unit([big[1] + 0.3, -big[0] + 0.2, 0.5]))
  const l3 = dot(
    axis,
    [0, 1, 2].map((r) =>
      dot([norm[r * 3] ?? 0, norm[r * 3 + 1] ?? 0, norm[r * 3 + 2] ?? 0], axis),
    ) as V,
  )
  const l2 = 1 - l1 - l3
  if (l3 > 0.02 || l2 < 0.15) return null
  // The rim glyphs sit at the end the default view looks at (the camera is at +X, −Y, +Z in
  // model space), so a vertical hole gets them on top and a hole in an upright at its front.
  if (dot(axis, [1, -1, 1]) < 0) axis = [-axis[0], -axis[1], -axis[2]]
  const u = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  const v = cross(axis, u)
  // Circle through the points across the axis: algebraic least squares (Kåsa).
  let [sx, sy, sxx, syy, sxy, sxz, syz, sz, n] = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  let top = -Infinity
  for (const { p, corners } of samples) {
    for (const q of corners) top = Math.max(top, dot(q, axis))
    const x = dot(p, u)
    const y = dot(p, v)
    const z = x * x + y * y
    sx += x
    sy += y
    sxx += x * x
    syy += y * y
    sxy += x * y
    sxz += x * z
    syz += y * z
    sz += z
    n += 1
  }
  // Solve [[sxx sxy sx][sxy syy sy][sx sy n]] · [2cx 2cy k] = [sxz syz sz].
  const A = [sxx, sxy, sx, sxy, syy, sy, sx, sy, n]
  const D = det3(A)
  if (Math.abs(D) < 1e-12) return null
  const col = (i: number) =>
    A.map((x, k) => (k % 3 === i ? ([sxz, syz, sz][Math.floor(k / 3)] ?? 0) : x))
  const cx = det3(col(0)) / D / 2
  const cy = det3(col(1)) / D / 2
  const k = det3(col(2)) / D
  const radius = Math.sqrt(Math.max(0, k + cx * cx + cy * cy))
  if (!(radius > 0)) return null
  // Hole or boss: do the normals point at the axis?
  let inward = 0
  const angles: number[] = []
  for (const { p, n: nn } of samples) {
    const x = dot(p, u) - cx
    const y = dot(p, v) - cy
    inward += -(x * dot(nn, u) + y * dot(nn, v))
    angles.push(Math.atan2(y, x))
  }
  return { axis, u, v, cx, cy, radius, top, hole: inward > 0, angles }
}

/** Points round the rim at the cylinder's top end, outside a hole, inside a boss's edge. */
function ringAnchors(
  c: NonNullable<ReturnType<typeof cylinderOf>>,
  count: number,
  spacing: number,
  outset: number,
): GlyphAnchor[] {
  const r = c.hole ? c.radius + outset : Math.max(c.radius * 0.5, c.radius - outset)
  // The arc the face covers: the full turn, or the span outside the largest gap between points.
  const sorted = c.angles.toSorted((a, b) => a - b)
  let gap = 0
  let start = -Math.PI
  sorted.forEach((a, i) => {
    const next = i + 1 < sorted.length ? (sorted[i + 1] ?? a) : (sorted[0] ?? a) + 2 * Math.PI
    if (next - a > gap) [gap, start] = [next - a, next]
  })
  const full = gap < Math.PI / 6
  const span = full ? 2 * Math.PI : 2 * Math.PI - gap
  const fit = Math.max(1, Math.floor((span * r) / spacing) + (full ? 0 : 1))
  const k = Math.max(1, Math.min(count, fit))
  return Array.from({ length: k }, (_, i) => {
    const a = full ? start + (i * span) / k : start + (k === 1 ? span / 2 : (i * span) / (k - 1))
    const x = c.cx + r * Math.cos(a)
    const y = c.cy + r * Math.sin(a)
    const at: V = [0, 1, 2].map(
      (d) => x * (c.u[d] ?? 0) + y * (c.v[d] ?? 0) + c.top * (c.axis[d] ?? 0),
    ) as V
    return { at, normal: c.axis }
  })
}

interface AnchorOptions {
  readonly count: number
  readonly spacing: number
  readonly outset?: number
}

/**
 * Where to draw about `count` glyphs on the faces of one support or load (triangle indices per
 * face), no two closer than `spacing` (a glyph's width, so they never overlap at any zoom). Each
 * face is placed on its own: a hole or boss gets a ring at its top rim, `outset` outside the bore,
 * facing along the axis (glyphs inside a bore are hidden by it and bunch together); any other face
 * gets well-spread points (farthest-point sampling from its middle) with the face normal there.
 */
export function glyphAnchors(
  s: DrawnSurface,
  faces: readonly (readonly number[])[],
  opts: AnchorOptions,
): GlyphAnchor[] {
  const groups = faces.filter((f) => f.length > 0)
  const per = { ...opts, count: Math.max(2, Math.ceil(opts.count / Math.max(1, groups.length))) }
  const out: GlyphAnchor[] = []
  for (const f of groups)
    for (const a of faceAnchors(s, f, groups.length === 1 ? opts : per))
      if (out.every((b) => dist(a.at, b.at) >= opts.spacing)) out.push(a)
  return out
}

function faceAnchors(
  s: DrawnSurface,
  triangles: readonly number[],
  opts: AnchorOptions,
): GlyphAnchor[] {
  const samples = samplesOf(s, triangles).filter((x) => x.area > 0)
  if (samples.length === 0) return []
  const cyl = cylinderOf(samples)
  if (cyl) return ringAnchors(cyl, opts.count, opts.spacing, opts.outset ?? opts.spacing * 0.3)
  let area = 0
  const mid: V = [0, 0, 0]
  for (const x of samples) {
    for (let k = 0; k < 3; k++) mid[k] = (mid[k] ?? 0) + (x.p[k] ?? 0) * x.area
    area += x.area
  }
  const centre: V = [mid[0] / area, mid[1] / area, mid[2] / area]
  let first = 0
  samples.forEach((x, i) => {
    if (dist(x.p, centre) < dist(samples[first]?.p ?? centre, centre)) first = i
  })
  const chosen = [first]
  const near = samples.map((x) => dist(x.p, samples[first]?.p ?? centre))
  while (chosen.length < opts.count) {
    let far = -1
    near.forEach((d, i) => {
      if (far < 0 || d > (near[far] ?? 0)) far = i
    })
    if (far < 0 || (near[far] ?? 0) < opts.spacing) break
    chosen.push(far)
    const fp = samples[far]?.p ?? centre
    samples.forEach((x, i) => {
      near[i] = Math.min(near[i] ?? Infinity, dist(x.p, fp))
    })
  }
  return chosen.map((i) => ({ at: samples[i]?.p ?? centre, normal: samples[i]?.n ?? [0, 0, 1] }))
}
