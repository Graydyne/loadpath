/**
 * Section views: a plane cuts the part, the side its normal points to is removed, and the cut
 * face is filled from the volume field. The plane is any plane: across an axis, through a point
 * (a spot of the run, a picked face's centre) or in a face's own plane. The app (a shader
 * discards what `sideOf` puts on the removed side, and draws `sectionCap`) and the headless
 * renderer (which clips its triangles with `clipSurface` and adds the same cap) both read this
 * module, so the plane, the cut and the values on the cut face cannot differ between them. Pure:
 * arrays in, arrays out.
 */
import { type PlacedClip, axisVector, normalise, sectionCaptionText } from "@loadpath/contracts"
import type { V3 } from "./plot"

/** A resolved section plane: which way it faces, where it lies, and the section it came from. */
export interface ClipPlane {
  /** The unit normal: the way the cut face looks, toward the removed side. */
  readonly normal: V3
  /** dot(normal, p) for every point p on the plane. */
  readonly offset: number
  /** A point on the plane: the one it passes through, else the middle of the part on it. */
  readonly point: V3
  /** The section as asked for, for its caption. */
  readonly clip: PlacedClip
}

/** The section's unit normal (a vector normal is normalised; the schema refuses a zero one). */
export const clipNormal = (clip: Pick<PlacedClip, "normal">): V3 => {
  const n = typeof clip.normal === "string" ? axisVector(clip.normal) : normalise(clip.normal)
  return n === null ? [0, 0, 1] : [n[0], n[1], n[2]]
}

const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** The part's extent along a direction, from its surface vertices: [lowest, highest] of dot(n, p). */
export function extentAlong(positions: ArrayLike<number>, normal: V3): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const v =
      (positions[i] ?? 0) * normal[0] +
      (positions[i + 1] ?? 0) * normal[1] +
      (positions[i + 2] ?? 0) * normal[2]
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return Number.isFinite(lo) ? [lo, hi] : [0, 0]
}

/** The middle of the part's bounding box. */
const centreOf = (positions: ArrayLike<number>): V3 => {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k] ?? 0
      if (v < (lo[k] ?? 0)) lo[k] = v
      if (v > (hi[k] ?? 0)) hi[k] = v
    }
  const mid = (k: number) => (Number.isFinite(lo[k]) ? ((lo[k] ?? 0) + (hi[k] ?? 0)) / 2 : 0)
  return [mid(0), mid(1), mid(2)]
}

/** The point on the plane dot(n, p) = offset nearest `p`. */
const onPlane = (p: V3, n: V3, offset: number): V3 => {
  const d = offset - dot3(n, p)
  return [p[0] + d * n[0], p[1] + d * n[1], p[2] + d * n[2]]
}

/** The plane a section asks for, on the part whose surface vertices are `positions`. */
export function clipPlane(clip: PlacedClip, positions: ArrayLike<number>): ClipPlane {
  const normal = clipNormal(clip)
  const centre = centreOf(positions)
  if (clip.through !== undefined) {
    const point: V3 = [clip.through[0], clip.through[1], clip.through[2]]
    return { normal, offset: dot3(normal, point), point, clip }
  }
  // `at` is a coordinate on the axis; along a −axis normal the offset is its negative.
  const sign = normal[0] + normal[1] + normal[2]
  const [lo, hi] = extentAlong(positions, normal)
  const offset = clip.at === undefined ? (lo + hi) / 2 : sign * clip.at
  return { normal, offset, point: onPlane(centre, normal, offset), clip }
}

/** The same plane moved along its normal to `offset` (the panel's slider), keeping its facing. */
export function movePlane(plane: ClipPlane, offset: number): PlacedClip {
  const { normal: n, clip } = plane
  if (typeof clip.normal === "string") {
    const sign = n[0] + n[1] + n[2]
    return { normal: clip.normal, at: sign * offset }
  }
  return { normal: clip.normal, through: onPlane(plane.point, n, offset) }
}

/** Signed distance of a point from the plane: positive on the removed side. */
export const sideOf = (plane: ClipPlane, x: number, y: number, z: number): number =>
  plane.normal[0] * x + plane.normal[1] * y + plane.normal[2] * z - plane.offset

/**
 * The plane as the app's shaders take it, [nx, ny, nz, d]: a point p is removed when
 * dot(n, p) − d > 0, the same test as `sideOf`.
 */
export const clipUniform = (plane: ClipPlane): readonly [number, number, number, number] => [
  plane.normal[0],
  plane.normal[1],
  plane.normal[2],
  plane.offset,
]

/** True when the section removes the point: one rule for callouts, probes and the cut itself. */
export const removedBy = (plane: ClipPlane, p: V3): boolean => sideOf(plane, p[0], p[1], p[2]) > 0

/** "Section at z = 10 mm", "Section through the weakest spot, across y": both renderers' line. */
export const sectionCaption = (plane: ClipPlane): string => sectionCaptionText(plane.clip)

/**
 * Vertices made on edges: vertex i lies between source vertices `a[i]` and `b[i]`, at `w[i]` of
 * the way from a to b. Any field on the sources is carried over with `blendField`.
 */
export interface Blend {
  readonly a: Uint32Array
  readonly b: Uint32Array
  readonly w: Float32Array
}

/** A field on the source vertices (`width` values each), at the blended vertices. */
export function blendField(blend: Blend, field: ArrayLike<number>, width = 1): Float32Array {
  const n = blend.w.length
  const out = new Float32Array(n * width)
  for (let i = 0; i < n; i++) {
    const a = (blend.a[i] ?? 0) * width
    const b = (blend.b[i] ?? 0) * width
    const w = blend.w[i] ?? 0
    for (let k = 0; k < width; k++) {
      const va = field[a + k] ?? 0
      out[i * width + k] = va + w * ((field[b + k] ?? 0) - va)
    }
  }
  return out
}

/** A 0/1 flag on the source vertices, at the blended vertices: 1 only where both ends are 1. */
export function blendFlags(blend: Blend, flags: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(blend.w.length)
  for (let i = 0; i < out.length; i++)
    out[i] = (flags[blend.a[i] ?? 0] ?? 0) === 1 && (flags[blend.b[i] ?? 0] ?? 0) === 1 ? 1 : 0
  return out
}

/** Collects edge vertices once per edge, kept end first, so neighbours share them. */
class EdgeVertices {
  private readonly index = new Map<number, number>()
  readonly a: number[] = []
  readonly b: number[] = []
  readonly w: number[] = []
  constructor(
    private readonly count: number,
    private readonly side: (i: number) => number,
    private readonly offset: number,
  ) {}
  /** The vertex where the plane crosses the edge from kept vertex `k` to removed vertex `r`. */
  at(k: number, r: number): number {
    const key = k * this.count + r
    const hit = this.index.get(key)
    if (hit !== undefined) return hit
    const dk = this.side(k)
    const dr = this.side(r)
    const i = this.offset + this.w.length
    this.index.set(key, i)
    this.a.push(k)
    this.b.push(r)
    this.w.push(dr === dk ? 0 : -dk / (dr - dk))
    return i
  }
  blend(): Blend {
    return {
      a: Uint32Array.from(this.a),
      b: Uint32Array.from(this.b),
      w: Float32Array.from(this.w),
    }
  }
}

const positionsOf = (src: ArrayLike<number>, blend: Blend): Float32Array =>
  blendField(blend, src, 3)

/** The part's surface with the removed side cut off. */
export interface ClippedSurface {
  /** The source vertices, unchanged and in order, then the vertices made on cut edges. */
  readonly positions: Float32Array
  /** Triangles over `positions`, wound as their source triangles. */
  readonly indices: Uint32Array
  /** The source triangle's face id for each triangle; absent when the source had none. */
  readonly faceIds?: Uint32Array
  /** The cut-edge vertices, from source vertex pairs (vertex `sourceCount + i` is blend `i`). */
  readonly added: Blend
  readonly sourceCount: number
}

/**
 * Cut a triangle surface by the plane: triangles on the kept side stay, those across it are
 * clipped (Sutherland–Hodgman, so winding is kept), the rest are dropped. Source vertices keep
 * their indices, so anything indexed by them (callouts, probes) still points at the same place.
 */
export function clipSurface(
  surface: {
    readonly positions: Float32Array
    readonly indices: Uint32Array
    readonly faceIds?: Uint32Array
  },
  plane: ClipPlane,
): ClippedSurface {
  const { positions, indices, faceIds } = surface
  const n = positions.length / 3
  const d = new Float64Array(n)
  for (let i = 0; i < n; i++)
    d[i] = sideOf(
      plane,
      positions[i * 3] ?? 0,
      positions[i * 3 + 1] ?? 0,
      positions[i * 3 + 2] ?? 0,
    )
  const edges = new EdgeVertices(n, (i) => d[i] ?? 0, n)
  const out: number[] = []
  const outFaces: number[] = []
  const poly: number[] = []
  for (let t = 0; t < indices.length / 3; t++) {
    const v = [indices[t * 3] ?? 0, indices[t * 3 + 1] ?? 0, indices[t * 3 + 2] ?? 0]
    const kept = v.map((i) => (d[i] ?? 0) <= 0)
    if (kept.every(Boolean)) {
      out.push(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0)
      if (faceIds) outFaces.push(faceIds[t] ?? 0)
      continue
    }
    if (!kept.some(Boolean)) continue
    poly.length = 0
    for (let k = 0; k < 3; k++) {
      const cur = v[k] ?? 0
      const next = v[(k + 1) % 3] ?? 0
      const curIn = kept[k] ?? false
      const nextIn = kept[(k + 1) % 3] ?? false
      if (curIn) poly.push(cur)
      if (curIn !== nextIn) poly.push(curIn ? edges.at(cur, next) : edges.at(next, cur))
    }
    for (let k = 1; k + 1 < poly.length; k++) {
      out.push(poly[0] ?? 0, poly[k] ?? 0, poly[k + 1] ?? 0)
      if (faceIds) outFaces.push(faceIds[t] ?? 0)
    }
  }
  const added = edges.blend()
  const all = new Float32Array((n + added.w.length) * 3)
  all.set(positions.subarray(0, n * 3))
  all.set(positionsOf(positions, added), n * 3)
  return {
    positions: all,
    indices: Uint32Array.from(out),
    ...(faceIds ? { faceIds: Uint32Array.from(outFaces) } : {}),
    added,
    sourceCount: n,
  }
}

/** The solved volume: every node, and the quadratic tets (C3D10 order) over them. */
export interface VolumeMesh {
  /** xyz per node, mm. */
  readonly positions: ArrayLike<number>
  /** 10 node indices per element: 4 corners, then the mid-edge nodes 12 23 31 14 24 34. */
  readonly elements: Uint32Array
}

/**
 * Each quadratic tet as eight linear ones through its mid-edge nodes: four at the corners and the
 * inner octahedron split along its shortest diagonal into four more. The cut face then follows
 * the field the solver's mid-edge values describe, not only the corners'.
 */
const CORNER_TETS: readonly (readonly [number, number, number, number])[] = [
  [0, 4, 6, 7],
  [4, 1, 5, 8],
  [6, 5, 2, 9],
  [7, 8, 9, 3],
]

/** The octahedron's three diagonals (opposite mid-edge nodes) and the ring of four round each. */
const DIAGONALS: readonly (readonly [number, number, readonly [number, number, number, number]])[] =
  [
    [4, 9, [5, 8, 7, 6]],
    [5, 7, [4, 8, 9, 6]],
    [6, 8, [4, 5, 9, 7]],
  ]

/** The four tets of the octahedron round its shortest diagonal, for one element's nodes. */
function innerTets(
  ids: readonly number[],
  p: ArrayLike<number>,
): (readonly [number, number, number, number])[] {
  let best = DIAGONALS[0] ?? [4, 9, [5, 8, 7, 6]]
  let bestLength = Infinity
  for (const diagonal of DIAGONALS) {
    const a = (ids[diagonal[0]] ?? 0) * 3
    const b = (ids[diagonal[1]] ?? 0) * 3
    const length = Math.hypot(
      (p[a] ?? 0) - (p[b] ?? 0),
      (p[a + 1] ?? 0) - (p[b + 1] ?? 0),
      (p[a + 2] ?? 0) - (p[b + 2] ?? 0),
    )
    if (length < bestLength) [best, bestLength] = [diagonal, length]
  }
  const [a, b, ring] = best
  return [0, 1, 2, 3].map((k) => [a, b, ring[k] ?? 0, ring[(k + 1) % 4] ?? 0] as const)
}

/** The cut face: triangles on the plane, facing its normal, with vertices on volume edges. */
export interface SectionCap {
  readonly positions: Float32Array
  readonly indices: Uint32Array
  /** Each vertex between two volume nodes: carry nodal fields over with `blendField`. */
  readonly blend: Blend
}

/** The face where the plane cuts the volume (marching tetrahedra over each element's sub-tets). */
export function sectionCap(volume: VolumeMesh, plane: ClipPlane): SectionCap {
  const p = volume.positions
  const nodes = p.length / 3
  const d = new Float64Array(nodes)
  for (let i = 0; i < nodes; i++)
    d[i] = sideOf(plane, p[i * 3] ?? 0, p[i * 3 + 1] ?? 0, p[i * 3 + 2] ?? 0)
  const edges = new EdgeVertices(nodes, (i) => d[i] ?? 0, 0)
  const tris: number[] = []
  const el = volume.elements
  const ids: number[] = Array.from({ length: 10 }, () => 0)
  for (let e = 0; e < el.length / 10; e++) {
    let removed = 0
    for (let k = 0; k < 10; k++) {
      const id = el[e * 10 + k] ?? 0
      ids[k] = id
      if ((d[id] ?? 0) > 0) removed += 1
    }
    if (removed === 0 || removed === 10) continue
    for (const sub of [...CORNER_TETS, ...innerTets(ids, p)]) {
      const kept: number[] = []
      const gone: number[] = []
      for (const k of sub) {
        const id = ids[k] ?? 0
        if ((d[id] ?? 0) > 0) gone.push(id)
        else kept.push(id)
      }
      if (gone.length === 0 || kept.length === 0) continue
      if (kept.length === 1 || gone.length === 1) {
        // One vertex alone on its side: a triangle on the three edges from it.
        const [lone, others, loneKept] =
          kept.length === 1 ? [kept[0] ?? 0, gone, true] : [gone[0] ?? 0, kept, false]
        const [x, y, z] = others.map((o) => (loneKept ? edges.at(lone, o) : edges.at(o, lone)))
        tris.push(x ?? 0, y ?? 0, z ?? 0)
      } else {
        // Two and two: a quad, its corners in order round the cut.
        const [k0 = 0, k1 = 0] = kept
        const [r0 = 0, r1 = 0] = gone
        const q = [edges.at(k0, r0), edges.at(k0, r1), edges.at(k1, r1), edges.at(k1, r0)]
        tris.push(q[0] ?? 0, q[1] ?? 0, q[2] ?? 0, q[0] ?? 0, q[2] ?? 0, q[3] ?? 0)
      }
    }
  }
  const blend = edges.blend()
  const positions = positionsOf(p, blend)
  // Wind every triangle to face the plane's normal (toward the removed side, where one looks from).
  const indices = Uint32Array.from(tris)
  const at = (i: number, c: number) => positions[i * 3 + c] ?? 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] ?? 0
    const b = indices[t + 1] ?? 0
    const c = indices[t + 2] ?? 0
    const ux = at(b, 0) - at(a, 0)
    const uy = at(b, 1) - at(a, 1)
    const uz = at(b, 2) - at(a, 2)
    const vx = at(c, 0) - at(a, 0)
    const vy = at(c, 1) - at(a, 1)
    const vz = at(c, 2) - at(a, 2)
    const n: V3 = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    if (dot3(n, plane.normal) < 0) {
      indices[t + 1] = c
      indices[t + 2] = b
    }
  }
  return { positions, indices, blend }
}
