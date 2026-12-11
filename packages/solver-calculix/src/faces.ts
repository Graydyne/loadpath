import { add, cross, dot, norm, scale, sub, unit } from "./math.ts"
import type { Axis, ElementFace, SolverMesh, Vec3 } from "./types.ts"

/*
 * Integration over the quadratic faces of a C3D10 mesh: what every surface load's part turns
 * into consistent nodal forces.
 */

/** CalculiX C3D10 faces as node slots: corners a b c (normal a→b × a→c points into the element), then midsides ab bc ca. */
const CCX_TET10_FACES = [
  [0, 1, 2, 4, 5, 6],
  [0, 3, 1, 7, 8, 4],
  [1, 3, 2, 8, 9, 5],
  [2, 3, 0, 9, 7, 6],
] as const

/** Dunavant degree-5 rule on the unit triangle: barycentric (L1, L2, L3) and weight (sum 1/2). */
const TRI_RULE: readonly (readonly [number, number, number, number])[] = (() => {
  const w0 = 0.225 / 2
  const [a1, b1, w1] = [0.05971587178977, 0.470142064105115, 0.132394152788506 / 2]
  const [a2, b2, w2] = [0.797426985353087, 0.101286507323456, 0.125939180544827 / 2]
  return [
    [1 / 3, 1 / 3, 1 / 3, w0],
    [a1, b1, b1, w1],
    [b1, a1, b1, w1],
    [b1, b1, a1, w1],
    [a2, b2, b2, w2],
    [b2, a2, b2, w2],
    [b2, b2, a2, w2],
  ]
})()

/** Quadratic triangle shape functions and their (r, s) derivatives at barycentric (l1, l2, l3), r = l2, s = l3. */
const tri6 = (l1: number, l2: number, l3: number) => {
  const n = [
    l1 * (2 * l1 - 1),
    l2 * (2 * l2 - 1),
    l3 * (2 * l3 - 1),
    4 * l1 * l2,
    4 * l2 * l3,
    4 * l3 * l1,
  ]
  const dr = [-(4 * l1 - 1), 4 * l2 - 1, 0, 4 * (l1 - l2), 4 * l3, -4 * l3]
  const ds = [-(4 * l1 - 1), 0, 4 * l3 - 1, -4 * l2, 4 * l2, 4 * (l1 - l3)]
  return { n, dr, ds }
}
const TRI_SHAPES = TRI_RULE.map(([l1, l2, l3, w]) => ({ ...tri6(l1, l2, l3), w }))

export const nodeAt = (mesh: SolverMesh, i: number): Vec3 => [
  mesh.nodes[3 * i] ?? NaN,
  mesh.nodes[3 * i + 1] ?? NaN,
  mesh.nodes[3 * i + 2] ?? NaN,
]

/** Node indices of an element face in CalculiX order (corners, then midsides). */
export const faceNodes = (mesh: SolverMesh, [element, face]: ElementFace): number[] =>
  (CCX_TET10_FACES[face - 1] ?? []).map((slot) => mesh.elements[10 * element + slot] ?? 0)

export interface FacePoint {
  /** Shape function values at the point, matching `nodes`. */
  readonly n: readonly number[]
  readonly x: Vec3
  /** Inward unit normal. */
  readonly inward: Vec3
  /** Area weight of the point (|x_r × x_s| · w). */
  readonly dA: number
}

/** Quadrature points over curved 6-node faces (isoparametric, exact area on curved faces up to degree 5). */
export const forEachFacePoint = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  visit: (nodes: readonly number[], point: FacePoint) => void,
): void => {
  for (const face of faces) {
    const nodes = faceNodes(mesh, face)
    const xs = nodes.map((i) => nodeAt(mesh, i))
    for (const { n, dr, ds, w } of TRI_SHAPES) {
      let x: Vec3 = [0, 0, 0]
      let xr: Vec3 = [0, 0, 0]
      let xsDeriv: Vec3 = [0, 0, 0]
      xs.forEach((p, k) => {
        x = add(x, scale(p, n[k] ?? 0))
        xr = add(xr, scale(p, dr[k] ?? 0))
        xsDeriv = add(xsDeriv, scale(p, ds[k] ?? 0))
      })
      const area = cross(xr, xsDeriv)
      const jac = norm(area)
      visit(nodes, { n, x, inward: scale(area, 1 / jac), dA: jac * w })
    }
  }
}

/** Forces on mesh nodes, node index → force (N). */
export type NodalForces = Map<number, Vec3>

export const accumulate = (forces: NodalForces, node: number, f: Vec3): void => {
  forces.set(node, add(forces.get(node) ?? [0, 0, 0], f))
}

/** Consistent nodal forces ∫ N_i t(x) dA for a traction field over the faces. */
export const integrateTraction = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  traction: (point: FacePoint) => Vec3,
): NodalForces => {
  const forces: NodalForces = new Map()
  forEachFacePoint(mesh, faces, (nodes, point) => {
    const t = scale(traction(point), point.dA)
    nodes.forEach((node, k) => accumulate(forces, node, scale(t, point.n[k] ?? 0)))
  })
  return forces
}

/**
 * Each node's consistent share of the faces' area, ∫ N_i dA, mm²: Σ p_i a_i over the nodes is the
 * force of a pressure p given at the nodes (a 6-node face's corners get none, its midsides a third).
 */
export const nodalAreas = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
): ReadonlyMap<number, number> => {
  const out = new Map<number, number>()
  forEachFacePoint(mesh, faces, (nodes, p) =>
    nodes.forEach((node, k) => out.set(node, (out.get(node) ?? 0) + (p.n[k] ?? 0) * p.dA)),
  )
  return out
}

export const faceArea = (mesh: SolverMesh, faces: readonly ElementFace[]): number => {
  let area = 0
  forEachFacePoint(mesh, faces, (_, p) => (area += p.dA))
  return area
}

/** The part of `x − origin` across the axis. */
export const radialFrom = (axis: Axis, x: Vec3): Vec3 => {
  const a = unit(axis.direction)
  const d = sub(x, axis.origin)
  return sub(d, scale(a, dot(d, a)))
}
