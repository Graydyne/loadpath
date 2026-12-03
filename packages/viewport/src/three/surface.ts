import { BufferAttribute, BufferGeometry } from "three"

/**
 * A triangulated surface, as the viewport consumes it. Faces are referenced by index into
 * `faceIds` so per-face state can be written into a vertex attribute.
 */
export interface SurfaceInput {
  /** xyz per vertex. */
  readonly positions: Float32Array
  /** Optional xyz per vertex; computed per triangle when absent. */
  readonly normals?: Float32Array
  /** Three vertex indices per triangle. */
  readonly indices: Uint32Array
  /** Face index (into faceIds) per triangle. */
  readonly triangleFace: Uint32Array
  readonly faceIds: readonly string[]
}

/** Optional per-vertex fields on the input vertices, expanded with the geometry. */
export interface SurfaceFields {
  /** One value per input vertex. */
  readonly scalar?: Float32Array
  /** 1 per input vertex whose value is real, 0 inside an excluded singular region (default 1). */
  readonly trusted?: Float32Array
  /** xyz per input vertex. */
  readonly displacement?: Float32Array
}

export interface SurfaceGeometry {
  readonly geometry: BufferGeometry
  /** Face index per expanded triangle (same order as the input triangles). */
  readonly triangleFace: Uint32Array
  readonly faceIds: readonly string[]
  /** Input vertex index for every expanded vertex, so fields can be re-expanded. */
  readonly sourceVertex: Uint32Array
}

/**
 * Expand an indexed surface into a non-indexed geometry with the attributes the part
 * material reads: `position`, `normal`, `bary`, `faceState`, `scalar`, `trusted`,
 * `displacement`.
 * Non-indexed so every triangle has its own barycentric coordinates (mesh lines) and
 * every face its own normals (crisp creases).
 */
export function buildSurfaceGeometry(
  input: SurfaceInput,
  fields: SurfaceFields = {},
): SurfaceGeometry {
  const triCount = input.indices.length / 3
  const vCount = triCount * 3
  const pos = new Float32Array(vCount * 3)
  const nor = new Float32Array(vCount * 3)
  const bary = new Float32Array(vCount * 3)
  const state = new Float32Array(vCount)
  const scalar = new Float32Array(vCount)
  const trusted = new Float32Array(vCount).fill(1)
  const disp = new Float32Array(vCount * 3)
  const source = new Uint32Array(vCount)

  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const src = input.indices[t * 3 + k] ?? 0
      const dst = t * 3 + k
      source[dst] = src
      for (let c = 0; c < 3; c++) {
        pos[dst * 3 + c] = input.positions[src * 3 + c] ?? 0
        if (input.normals) nor[dst * 3 + c] = input.normals[src * 3 + c] ?? 0
        if (fields.displacement) disp[dst * 3 + c] = fields.displacement[src * 3 + c] ?? 0
      }
      bary[dst * 3 + k] = 1
      if (fields.scalar) scalar[dst] = fields.scalar[src] ?? 0
      if (fields.trusted) trusted[dst] = fields.trusted[src] ?? 1
    }
    if (!input.normals) writeFlatNormal(pos, nor, t)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(pos, 3))
  geometry.setAttribute("normal", new BufferAttribute(nor, 3))
  geometry.setAttribute("bary", new BufferAttribute(bary, 3))
  geometry.setAttribute("faceState", new BufferAttribute(state, 1))
  geometry.setAttribute("scalar", new BufferAttribute(scalar, 1))
  geometry.setAttribute("trusted", new BufferAttribute(trusted, 1))
  geometry.setAttribute("displacement", new BufferAttribute(disp, 3))
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return {
    geometry,
    triangleFace: input.triangleFace,
    faceIds: input.faceIds,
    sourceVertex: source,
  }
}

const at = (a: Float32Array, i: number) => a[i] ?? 0

function writeFlatNormal(pos: Float32Array, nor: Float32Array, t: number) {
  const o = t * 9
  const ax = at(pos, o + 3) - at(pos, o)
  const ay = at(pos, o + 4) - at(pos, o + 1)
  const az = at(pos, o + 5) - at(pos, o + 2)
  const bx = at(pos, o + 6) - at(pos, o)
  const by = at(pos, o + 7) - at(pos, o + 1)
  const bz = at(pos, o + 8) - at(pos, o + 2)
  let nx = ay * bz - az * by
  let ny = az * bx - ax * bz
  let nz = ax * by - ay * bx
  const l = Math.hypot(nx, ny, nz) || 1
  nx /= l
  ny /= l
  nz /= l
  for (let k = 0; k < 3; k++) {
    nor[o + k * 3] = nx
    nor[o + k * 3 + 1] = ny
    nor[o + k * 3 + 2] = nz
  }
}

/** Per-face display state written into the `faceState` attribute. Higher wins. */
export const FaceState = {
  none: 0,
  hover: 1,
  preview: 2,
  selected: 3,
  agent: 4,
} as const
export type FaceState = (typeof FaceState)[keyof typeof FaceState]

/** Write one state per face index into the geometry. Returns true when anything changed. */
export function writeFaceStates(
  surface: SurfaceGeometry,
  stateOfFace: (faceIndex: number) => FaceState,
): boolean {
  const attr = surface.geometry.getAttribute("faceState") as BufferAttribute
  const arr = attr.array as Float32Array
  let changed = false
  const cache = new Map<number, number>()
  for (let t = 0; t < surface.triangleFace.length; t++) {
    const f = surface.triangleFace[t] ?? 0
    let s = cache.get(f)
    if (s === undefined) {
      s = stateOfFace(f)
      cache.set(f, s)
    }
    const o = t * 3
    if (arr[o] !== s) {
      arr[o] = s
      arr[o + 1] = s
      arr[o + 2] = s
      changed = true
    }
  }
  if (changed) attr.needsUpdate = true
  return changed
}

/** Re-expand per-input-vertex fields into an existing surface geometry. */
export function writeSurfaceFields(surface: SurfaceGeometry, fields: SurfaceFields) {
  const g = surface.geometry
  if (fields.scalar) {
    const attr = g.getAttribute("scalar") as BufferAttribute
    const arr = attr.array as Float32Array
    for (let i = 0; i < surface.sourceVertex.length; i++)
      arr[i] = fields.scalar[surface.sourceVertex[i] ?? 0] ?? 0
    attr.needsUpdate = true
  }
  if (fields.trusted) {
    const attr = g.getAttribute("trusted") as BufferAttribute
    const arr = attr.array as Float32Array
    for (let i = 0; i < surface.sourceVertex.length; i++)
      arr[i] = fields.trusted[surface.sourceVertex[i] ?? 0] ?? 1
    attr.needsUpdate = true
  }
  if (fields.displacement) {
    const attr = g.getAttribute("displacement") as BufferAttribute
    const arr = attr.array as Float32Array
    for (let i = 0; i < surface.sourceVertex.length; i++) {
      const s = surface.sourceVertex[i] ?? 0
      arr[i * 3] = fields.displacement[s * 3] ?? 0
      arr[i * 3 + 1] = fields.displacement[s * 3 + 1] ?? 0
      arr[i * 3 + 2] = fields.displacement[s * 3 + 2] ?? 0
    }
    attr.needsUpdate = true
  }
}
