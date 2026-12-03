import type { FaceId, Vec3 } from "@loadpath/contracts"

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
