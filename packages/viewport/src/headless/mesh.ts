/**
 * View-independent mesh preparation: deformed positions, welded vertex normals and
 * feature edges (crease > 30°, open boundaries, and boundaries between CAD faces).
 */

export interface PreparedMesh {
  readonly vertexCount: number
  readonly triangleCount: number
  /** Deformed positions, xyz per vertex. */
  readonly positions: Float32Array
  readonly indices: Uint32Array
  /** Unit face normals, xyz per triangle (zero for degenerate triangles). */
  readonly faceNormals: Float32Array
  /** Unit vertex normals averaged over welded neighbours, xyz per vertex. */
  readonly vertexNormals: Float32Array
  /** Feature edge segments as pairs of vertex indices. */
  readonly edges: Uint32Array
  readonly bboxMin: readonly [number, number, number]
  readonly bboxMax: readonly [number, number, number]
  readonly diagonal: number
}

const CREASE_COS = Math.cos((30 * Math.PI) / 180)

export function prepareMesh(
  rest: Float32Array,
  indices: Uint32Array,
  faceIds: Uint32Array | undefined,
  displacement: Float32Array | undefined,
  deformScale: number,
): PreparedMesh {
  const nv = rest.length / 3
  const nt = indices.length / 3
  const positions = new Float32Array(rest.length)
  if (displacement)
    for (let i = 0; i < rest.length; i++)
      positions[i] = (rest[i] ?? 0) + (displacement[i] ?? 0) * deformScale
  else positions.set(rest)

  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < nv; i++) {
    for (let c = 0; c < 3; c++) {
      const v = positions[i * 3 + c] ?? 0
      if (v < (min[c] ?? Infinity)) min[c] = v
      if (v > (max[c] ?? -Infinity)) max[c] = v
    }
  }
  const diagonal = nv ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 1

  // Weld coincident vertices (tessellations duplicate vertices along CAD face boundaries).
  const weld = new Uint32Array(nv)
  const restMin = [Infinity, Infinity, Infinity]
  let restSpan = 0
  for (let i = 0; i < nv; i++)
    for (let c = 0; c < 3; c++) restMin[c] = Math.min(restMin[c] ?? 0, rest[i * 3 + c] ?? 0)
  for (let i = 0; i < nv; i++)
    for (let c = 0; c < 3; c++)
      restSpan = Math.max(restSpan, (rest[i * 3 + c] ?? 0) - (restMin[c] ?? 0))
  const q = restSpan > 0 ? 100000 / restSpan : 1
  const seen = new Map<number, number>()
  for (let i = 0; i < nv; i++) {
    const kx = Math.round(((rest[i * 3] ?? 0) - (restMin[0] ?? 0)) * q)
    const ky = Math.round(((rest[i * 3 + 1] ?? 0) - (restMin[1] ?? 0)) * q)
    const kz = Math.round(((rest[i * 3 + 2] ?? 0) - (restMin[2] ?? 0)) * q)
    const key = (kx * 100003 + ky) * 100003 + kz
    const hit = seen.get(key)
    if (hit === undefined) {
      seen.set(key, i)
      weld[i] = i
    } else weld[i] = hit
  }

  const faceNormals = new Float32Array(nt * 3)
  const acc = new Float32Array(nv * 3)
  for (let t = 0; t < nt; t++) {
    const a = indices[t * 3] ?? 0
    const b = indices[t * 3 + 1] ?? 0
    const c = indices[t * 3 + 2] ?? 0
    const ax = positions[a * 3] ?? 0
    const ay = positions[a * 3 + 1] ?? 0
    const az = positions[a * 3 + 2] ?? 0
    const ux = (positions[b * 3] ?? 0) - ax
    const uy = (positions[b * 3 + 1] ?? 0) - ay
    const uz = (positions[b * 3 + 2] ?? 0) - az
    const vx = (positions[c * 3] ?? 0) - ax
    const vy = (positions[c * 3 + 1] ?? 0) - ay
    const vz = (positions[c * 3 + 2] ?? 0) - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    for (const w of [weld[a] ?? 0, weld[b] ?? 0, weld[c] ?? 0]) {
      acc[w * 3] = (acc[w * 3] ?? 0) + nx
      acc[w * 3 + 1] = (acc[w * 3 + 1] ?? 0) + ny
      acc[w * 3 + 2] = (acc[w * 3 + 2] ?? 0) + nz
    }
    const l = Math.hypot(nx, ny, nz)
    if (l > 0) {
      faceNormals[t * 3] = nx / l
      faceNormals[t * 3 + 1] = ny / l
      faceNormals[t * 3 + 2] = nz / l
    }
  }
  const vertexNormals = new Float32Array(nv * 3)
  for (let i = 0; i < nv; i++) {
    const w = weld[i] ?? i
    const x = acc[w * 3] ?? 0
    const y = acc[w * 3 + 1] ?? 0
    const z = acc[w * 3 + 2] ?? 0
    const l = Math.hypot(x, y, z) || 1
    vertexNormals[i * 3] = x / l
    vertexNormals[i * 3 + 1] = y / l
    vertexNormals[i * 3 + 2] = z / l
  }

  // Edge adjacency over welded vertices. Value: first triangle + 1, or 0 once resolved.
  const firstTri = new Map<number, number>()
  const edgeList: number[] = []
  const isFeature = (t1: number, t2: number) => {
    if (faceIds && faceIds[t1] !== faceIds[t2]) return true
    const d =
      (faceNormals[t1 * 3] ?? 0) * (faceNormals[t2 * 3] ?? 0) +
      (faceNormals[t1 * 3 + 1] ?? 0) * (faceNormals[t2 * 3 + 1] ?? 0) +
      (faceNormals[t1 * 3 + 2] ?? 0) * (faceNormals[t2 * 3 + 2] ?? 0)
    // Opposite windings on a shared edge give d near −1 for a flat surface: treat |d| as the angle.
    return Math.abs(d) < CREASE_COS
  }
  const vertexOf = new Map<number, [number, number]>()
  for (let t = 0; t < nt; t++) {
    for (let e = 0; e < 3; e++) {
      const i0 = indices[t * 3 + e] ?? 0
      const i1 = indices[t * 3 + ((e + 1) % 3)] ?? 0
      const w0 = weld[i0] ?? 0
      const w1 = weld[i1] ?? 0
      if (w0 === w1) continue
      const key = w0 < w1 ? w0 * nv + w1 : w1 * nv + w0
      const prev = firstTri.get(key)
      if (prev === undefined) {
        firstTri.set(key, t + 1)
        vertexOf.set(key, [i0, i1])
      } else if (prev > 0) {
        if (isFeature(prev - 1, t)) edgeList.push(i0, i1)
        firstTri.set(key, 0)
      }
    }
  }
  for (const [key, t] of firstTri) {
    if (t > 0) {
      const v = vertexOf.get(key)
      if (v) edgeList.push(v[0], v[1])
    }
  }

  return {
    vertexCount: nv,
    triangleCount: nt,
    positions,
    indices,
    faceNormals,
    vertexNormals,
    edges: Uint32Array.from(edgeList),
    bboxMin: min,
    bboxMax: max,
    diagonal: diagonal || 1,
  }
}
