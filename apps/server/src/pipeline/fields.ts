import type { FaceId, Vec3 } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"

/*
 * Result fields on the outer skin, as flat typed arrays for the UI and the headless renderer.
 * The skin's 6-node triangles become 4 linear triangles each, so midside nodes carry values too.
 */

/** Numeric gmsh tag of a face id: "f12" → 12. */
export const faceTag = (face: FaceId | string): number => Number(face.slice(1))

/** CalculiX C3D10 local faces as 0-based corner indices: F1 = 1-2-3, F2 = 1-4-2, F3 = 2-4-3, F4 = 3-4-1. */
const LOCAL_FACES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [0, 3, 1],
  [1, 3, 2],
  [2, 3, 0],
]

const triangleKey = (a: number, b: number, c: number): string => {
  const sorted = [a, b, c].toSorted((x, y) => x - y)
  return `${sorted[0]},${sorted[1]},${sorted[2]}`
}

export interface Skin {
  /** Global mesh node index of each skin vertex. */
  readonly nodes: Uint32Array
  /** xyz per skin vertex, mm. */
  readonly positions: Float32Array
  /** Linear triangles over skin vertices, counter-clockwise from outside. */
  readonly indices: Uint32Array
  /** Gmsh face tag per linear triangle (f12 → 12); 0 when unknown. */
  readonly faceIds: Uint32Array
}

export const buildSkin = (mesh: VolumeMesh): Skin => {
  const faceOf = new Map<string, number>()
  for (const [face, pairs] of Object.entries(mesh.faceElementFaces)) {
    const tag = faceTag(face)
    for (const [element, local] of pairs) {
      const corners = LOCAL_FACES[local - 1]
      if (corners === undefined) continue
      const node = (k: number) => mesh.elements[10 * element + k] ?? 0
      faceOf.set(triangleKey(node(corners[0]), node(corners[1]), node(corners[2])), tag)
    }
  }
  const tris = mesh.surfaceTriangles
  const local = new Map<number, number>()
  const nodes: number[] = []
  const vertex = (global: number): number => {
    const existing = local.get(global)
    if (existing !== undefined) return existing
    local.set(global, nodes.length)
    nodes.push(global)
    return nodes.length - 1
  }
  const count = tris.length / 6
  const indices = new Uint32Array(count * 12)
  const faceIds = new Uint32Array(count * 4)
  for (let t = 0; t < count; t++) {
    const g = (k: number) => tris[6 * t + k] ?? 0
    const [a, b, c, ab, bc, ca] = [0, 1, 2, 3, 4, 5].map((k) => vertex(g(k))) as [
      number,
      number,
      number,
      number,
      number,
      number,
    ]
    indices.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], 12 * t)
    faceIds.fill(faceOf.get(triangleKey(g(0), g(1), g(2))) ?? 0, 4 * t, 4 * t + 4)
  }
  const positions = new Float32Array(nodes.length * 3)
  nodes.forEach((n, i) => {
    positions[3 * i] = mesh.nodes[3 * n] ?? 0
    positions[3 * i + 1] = mesh.nodes[3 * n + 1] ?? 0
    positions[3 * i + 2] = mesh.nodes[3 * n + 2] ?? 0
  })
  return { nodes: Uint32Array.from(nodes), positions, indices, faceIds }
}

/** Gather a per-node field (`width` values per node) onto the skin vertices as float32. */
export const onSkin = (skin: Skin, field: Float64Array, width = 1): Float32Array => {
  const out = new Float32Array(skin.nodes.length * width)
  skin.nodes.forEach((n, i) => {
    for (let k = 0; k < width; k++) out[width * i + k] = field[width * n + k] ?? 0
  })
  return out
}

/** Largest safety factor stored in fields; unstressed nodes would otherwise be infinite. */
export const SAFETY_FACTOR_CAP = 1000

export const safetyFactorField = (vonMises: Float64Array, yieldStrength: number): Float64Array =>
  vonMises.map((s) => (s > 0 ? Math.min(yieldStrength / s, SAFETY_FACTOR_CAP) : SAFETY_FACTOR_CAP))

export const displacementMagnitude = (displacement: Float64Array): Float64Array => {
  const out = new Float64Array(displacement.length / 3)
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.hypot(
      displacement[3 * i] ?? 0,
      displacement[3 * i + 1] ?? 0,
      displacement[3 * i + 2] ?? 0,
    )
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Point location and interpolation in a C3D10 mesh

const v = (x: Vec3, y: Vec3): Vec3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]]
const det3 = (x: Vec3, y: Vec3, z: Vec3) =>
  x[0] * (y[1] * z[2] - y[2] * z[1]) -
  x[1] * (y[0] * z[2] - y[2] * z[0]) +
  x[2] * (y[0] * z[1] - y[1] * z[0])

/** Barycentric coordinates of `p` in the straight-sided tet (a, b, c, d), or null if degenerate. */
const barycentric = (p: Vec3, a: Vec3, b: Vec3, c: Vec3, d: Vec3): number[] | null => {
  const ab = v(b, a)
  const ac = v(c, a)
  const ad = v(d, a)
  const ap = v(p, a)
  const det = det3(ab, ac, ad)
  if (Math.abs(det) < 1e-18) return null
  const l1 = det3(ap, ac, ad) / det
  const l2 = det3(ab, ap, ad) / det
  const l3 = det3(ab, ac, ap) / det
  return [1 - l1 - l2 - l3, l1, l2, l3]
}

/** Quadratic tet shape functions in C3D10 node order (corners, then edges 12 23 31 14 24 34). */
const shape = (l: readonly number[]): number[] => {
  const [a = 0, b = 0, c = 0, d = 0] = l
  return [
    a * (2 * a - 1),
    b * (2 * b - 1),
    c * (2 * c - 1),
    d * (2 * d - 1),
    4 * a * b,
    4 * b * c,
    4 * c * a,
    4 * a * d,
    4 * b * d,
    4 * c * d,
  ]
}

export type PointLocation =
  | { readonly kind: "inside"; readonly element: number; readonly weights: readonly number[] }
  | { readonly kind: "nearest-node"; readonly node: number; readonly distance: number }

const INSIDE_TOLERANCE = -1e-6

/** Find the element containing `p` (quadratic weights), else the nearest node. */
export const locatePoint = (mesh: VolumeMesh, p: Vec3): PointLocation => {
  const at = (i: number): Vec3 => [
    mesh.nodes[3 * i] ?? 0,
    mesh.nodes[3 * i + 1] ?? 0,
    mesh.nodes[3 * i + 2] ?? 0,
  ]
  const elements = mesh.elements.length / 10
  for (let e = 0; e < elements; e++) {
    const corner = (k: number) => at(mesh.elements[10 * e + k] ?? 0)
    const a = corner(0)
    const b = corner(1)
    const c = corner(2)
    const d = corner(3)
    // Cheap bounding-box reject before solving.
    if (
      p[0] < Math.min(a[0], b[0], c[0], d[0]) - 1e-9 ||
      p[0] > Math.max(a[0], b[0], c[0], d[0]) + 1e-9 ||
      p[1] < Math.min(a[1], b[1], c[1], d[1]) - 1e-9 ||
      p[1] > Math.max(a[1], b[1], c[1], d[1]) + 1e-9 ||
      p[2] < Math.min(a[2], b[2], c[2], d[2]) - 1e-9 ||
      p[2] > Math.max(a[2], b[2], c[2], d[2]) + 1e-9
    ) {
      continue
    }
    const l = barycentric(p, a, b, c, d)
    if (l !== null && l.every((x) => x >= INSIDE_TOLERANCE)) {
      return { kind: "inside", element: e, weights: shape(l) }
    }
  }
  let node = 0
  let best = Infinity
  for (let i = 0; i < mesh.nodes.length / 3; i++) {
    const q = at(i)
    const d = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])
    if (d < best) {
      best = d
      node = i
    }
  }
  return { kind: "nearest-node", node, distance: best }
}

/** Value of a per-node field (`width` values per node) at a located point. */
export const sampleAt = (
  mesh: VolumeMesh,
  location: PointLocation,
  field: Float64Array,
  width = 1,
): number[] => {
  const out = Array.from({ length: width }, () => 0)
  if (location.kind === "nearest-node") {
    for (let k = 0; k < width; k++) out[k] = field[width * location.node + k] ?? 0
    return out
  }
  location.weights.forEach((w, j) => {
    const n = mesh.elements[10 * location.element + j] ?? 0
    for (let k = 0; k < width; k++) out[k] = (out[k] ?? 0) + w * (field[width * n + k] ?? 0)
  })
  return out
}
