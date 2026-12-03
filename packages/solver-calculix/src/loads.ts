import { add, cross, dot, norm, scale, solve3, sub, unit } from "./math.ts"
import type { ElementFace, Load, SolverMesh, Vec3 } from "./types.ts"

/** CalculiX C3D10 faces as node slots: corners a b c (normal a→b × a→c points into the element), then midsides ab bc ca. */
export const CCX_TET10_FACES = [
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

interface FacePoint {
  /** Shape function values at the point, matching `nodes`. */
  readonly n: readonly number[]
  readonly x: Vec3
  /** Inward unit normal. */
  readonly inward: Vec3
  /** Area weight of the point (|x_r × x_s| · w). */
  readonly dA: number
}

/** Quadrature points over curved 6-node faces (isoparametric, exact area on curved faces up to degree 5). */
const forEachFacePoint = (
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

type NodalForces = Map<number, Vec3>

const accumulate = (forces: NodalForces, node: number, f: Vec3) => {
  forces.set(node, add(forces.get(node) ?? [0, 0, 0], f))
}

/** Consistent nodal forces ∫ N_i t(x) dA for a traction field over the faces. */
const integrateTraction = (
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

const faceArea = (mesh: SolverMesh, faces: readonly ElementFace[]): number => {
  let area = 0
  forEachFacePoint(mesh, faces, (_, p) => (area += p.dA))
  return area
}

const sumForces = (forces: NodalForces): Vec3 => {
  let total: Vec3 = [0, 0, 0]
  for (const f of forces.values()) total = add(total, f)
  return total
}

/** Uniform traction total / area: corner nodes of a flat face get 0, midside nodes area/3 each. */
export const faceForceLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  total: Vec3,
): NodalForces => {
  const traction = scale(total, 1 / faceArea(mesh, faces))
  return integrateTraction(mesh, faces, () => traction)
}

/** Consistent nodal forces of a pressure (positive into the material). */
const pressureLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  value: number,
): NodalForces => integrateTraction(mesh, faces, (p) => scale(p.inward, value))

const radialFrom = (axis: { origin: Vec3; direction: Vec3 }, x: Vec3): Vec3 => {
  const a = unit(axis.direction)
  const d = sub(x, axis.origin)
  return sub(d, scale(a, dot(d, a)))
}

/** A unit radial direction in the plane across the hole, with its area weight. */
interface RadialPoint {
  readonly u: number
  readonly v: number
  readonly w: number
}

const BEARING_TOLERANCE = 1e-10
const BEARING_MAX_ITERATIONS = 100
/**
 * On part of a hole the pressure may be centred off the load direction, but by at most 45°: past
 * that the faces miss most of the contact zone and the pressure piles up at their edge (2x the
 * whole-hole peak at 45°, 8x as the load reaches the edge of a half hole).
 */
const BEARING_MAX_SKEW = Math.cos(Math.PI / 4)

/**
 * The in-plane vector a for which the contact pressure p = max(0, r·a) over the points has the
 * resultant t: Σ w r max(0, r·a) = t. That resultant is the gradient of the convex function
 * ½ Σ w max(0, r·a)² − t·a, so this is Newton's method with a backtracking line search on it.
 * Undefined when no such a exists: the points do not face the load, so pressure cannot carry it.
 */
const bearingDirection = (
  points: readonly RadialPoint[],
  t: readonly [number, number],
): readonly [number, number] | undefined => {
  const tn = Math.hypot(t[0], t[1])
  const objective = (a0: number, a1: number) => {
    let f = 0
    for (const { u, v, w } of points) {
      const q = u * a0 + v * a1
      if (q > 0) f += 0.5 * w * q * q
    }
    return f - t[0] * a0 - t[1] * a1
  }
  // Start along t, scaled so the resultant has the right component along t.
  let c = 0
  for (const { u, v, w } of points) {
    const q = (u * t[0] + v * t[1]) / tn
    if (q > 0) c += w * q * q
  }
  if (!(c > 0)) return undefined
  let a0 = t[0] / c
  let a1 = t[1] / c
  for (let iteration = 0; iteration < BEARING_MAX_ITERATIONS; iteration++) {
    let [g0, g1, h00, h01, h11] = [-t[0], -t[1], 0, 0, 0]
    for (const { u, v, w } of points) {
      const q = u * a0 + v * a1
      if (q <= 0) continue
      g0 += w * u * q
      g1 += w * v * q
      h00 += w * u * u
      h01 += w * u * v
      h11 += w * v * v
    }
    if (Math.hypot(g0, g1) <= BEARING_TOLERANCE * tn) return [a0, a1]
    const det = h00 * h11 - h01 * h01
    if (!(det > 1e-14 * (h00 + h11) ** 2)) return undefined
    const d0 = -(h11 * g0 - h01 * g1) / det
    const d1 = -(h00 * g1 - h01 * g0) / det
    const f0 = objective(a0, a1)
    const slope = g0 * d0 + g1 * d1
    let step = 1
    while (step > 1e-12 && objective(a0 + step * d0, a1 + step * d1) > f0 + 1e-4 * step * slope) {
      step /= 2
    }
    a0 += step * d0
    a1 += step * d1
  }
  return undefined
}

/**
 * Bearing: contact pressure p = max(0, r·a) = |a| cos θ on the part of the hole facing the load,
 * pushing the material outward along the radius. On a whole hole that is the usual cosine over
 * half the bore; `a` is solved for so the resultant is exactly `total` on any part of a hole too.
 * `total` must be perpendicular to the axis (checked at the boundary). Undefined when the faces
 * do not face the load closely enough (see BEARING_MAX_SKEW).
 */
export const bearingLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  total: Vec3,
  axis: { origin: Vec3; direction: Vec3 },
): NodalForces | undefined => {
  const n = unit(axis.direction)
  const across = sub(total, scale(n, dot(total, n)))
  const e1 = unit(across)
  const e2 = cross(n, e1)
  const points: RadialPoint[] = []
  forEachFacePoint(mesh, faces, (_, p) => {
    const r = unit(radialFrom(axis, p.x))
    points.push({ u: dot(r, e1), v: dot(r, e2), w: p.dA })
  })
  const a = bearingDirection(points, [norm(across), 0])
  if (a === undefined || a[0] < BEARING_MAX_SKEW * Math.hypot(a[0], a[1])) return undefined
  const along = add(scale(e1, a[0]), scale(e2, a[1]))
  return integrateTraction(mesh, faces, (p) => {
    const r = unit(radialFrom(axis, p.x))
    return scale(r, Math.max(0, dot(r, along)))
  })
}

/**
 * Remote force and moment at `point`, distributed like a distributing coupling with weights
 * w_i = ∫ N_i dA: f_i = w_i (F / W + α × r_i), with α chosen so Σ r_i × f_i is the moment about
 * the weighted centroid. Σ f_i = F exactly.
 */
export const remoteLoads = (
  mesh: SolverMesh,
  faces: readonly ElementFace[],
  total: Vec3,
  point: Vec3,
  moment: Vec3,
): NodalForces | undefined => {
  const weights = new Map<number, number>()
  forEachFacePoint(mesh, faces, (nodes, p) =>
    nodes.forEach((node, k) => weights.set(node, (weights.get(node) ?? 0) + (p.n[k] ?? 0) * p.dA)),
  )
  let w = 0
  let centroid: Vec3 = [0, 0, 0]
  for (const [node, wi] of weights) {
    w += wi
    centroid = add(centroid, scale(nodeAt(mesh, node), wi))
  }
  centroid = scale(centroid, 1 / w)
  const m = add(moment, cross(sub(point, centroid), total))
  const j = [0, 0, 0, 0, 0, 0, 0, 0, 0]
  for (const [node, wi] of weights) {
    const r = sub(nodeAt(mesh, node), centroid)
    const rr = dot(r, r)
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) {
        j[3 * a + b] = (j[3 * a + b] ?? 0) + wi * ((a === b ? rr : 0) - (r[a] ?? 0) * (r[b] ?? 0))
      }
    }
  }
  const alpha = norm(m) === 0 ? ([0, 0, 0] as Vec3) : solve3(j, m)
  if (alpha === undefined) return undefined
  const forces: NodalForces = new Map()
  for (const [node, wi] of weights) {
    const r = sub(nodeAt(mesh, node), centroid)
    forces.set(node, scale(add(scale(total, 1 / w), cross(alpha, r)), wi))
  }
  return forces
}

const TET_EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
] as const
const TET_DL: readonly Vec3[] = [
  [-1, -1, -1],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

const dl = (i: number): Vec3 => TET_DL[i] ?? [0, 0, 0]

/** ccx's 4-point rule for C3D10 with the shape functions and their gradients at each point. */
const TET_SHAPES = (() => {
  const a = 0.5854101966249685
  const b = 0.1381966011250105
  const points = [
    [a, b, b, b],
    [b, a, b, b],
    [b, b, a, b],
    [b, b, b, a],
  ] as const
  return points.map((L) => {
    const li = (i: number): number => L[i as 0 | 1 | 2 | 3]
    const n = [...L.map((x) => x * (2 * x - 1)), ...TET_EDGES.map(([i, j]) => 4 * li(i) * li(j))]
    const grads: Vec3[] = [
      ...L.map((x, i) => scale(dl(i), 4 * x - 1)),
      ...TET_EDGES.map(([i, j]) => scale(add(scale(dl(i), li(j)), scale(dl(j), li(i))), 4)),
    ]
    return { n, grads, w: 1 / 24 }
  })
})()

/**
 * Consistent nodal body forces ρ a ∫ N_i dV, integrated with the same 4-point rule ccx uses for
 * GRAV, so they equal ccx's own load vector (corner shares are negative, as for any C3D10).
 */
const bodyForceLoads = (mesh: SolverMesh, forcePerVolume: Vec3): NodalForces => {
  const forces: NodalForces = new Map()
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const ids = Array.from({ length: 10 }, (_, k) => mesh.elements[10 * e + k] ?? 0)
    const xs = ids.map((i) => nodeAt(mesh, i))
    for (const { n, grads, w } of TET_SHAPES) {
      let jr: Vec3 = [0, 0, 0]
      let js: Vec3 = [0, 0, 0]
      let jt: Vec3 = [0, 0, 0]
      xs.forEach((x, k) => {
        const g = grads[k] ?? [0, 0, 0]
        jr = add(jr, scale(x, g[0]))
        js = add(js, scale(x, g[1]))
        jt = add(jt, scale(x, g[2]))
      })
      const dV = dot(cross(jr, js), jt) * w
      ids.forEach((node, k) => accumulate(forces, node, scale(forcePerVolume, (n[k] ?? 0) * dV)))
    }
  }
  return forces
}

/** What the deck needs for the loads, plus their nodal equivalent. */
export interface CompiledLoads {
  /**
   * Written as *CLOAD: every surface load, pressure included, as exact consistent nodal forces.
   * (A *DLOAD pressure would be integrated by ccx with a lower-order rule, which on curved faces
   * puts different forces on the nodes than the exact ones the reactions are corrected with.)
   */
  readonly nodalForces: NodalForces
  /** Written as *DLOAD GRAV (mm/s²). */
  readonly gravity: Vec3 | undefined
  /**
   * Every load as consistent nodal forces (the CLOADs plus ccx's own equivalent of GRAV). ccx
   * prints RF as the internal force, which includes loads acting on supported nodes; subtracting
   * these gives the true reaction.
   */
  readonly equivalentNodalForces: NodalForces
  readonly appliedTotal: Vec3
}

/** A load that cannot be applied as asked, by index into the request's loads. */
export interface LoadProblem {
  readonly kind:
    | "degenerateRemote" // the faces' nodes lie on one line, so they cannot carry a moment
    | "bearingFacesMissLoad" // no contact pressure on these faces has the requested resultant
  readonly load: number
}

export const compileLoads = (
  mesh: SolverMesh,
  loads: readonly Load[],
  density: number,
): CompiledLoads | { readonly problem: LoadProblem } => {
  const nodalForces: NodalForces = new Map()
  let gravity: Vec3 | undefined
  const addForces = (forces: NodalForces) => {
    for (const [node, f] of forces) accumulate(nodalForces, node, f)
  }
  for (const [index, load] of loads.entries()) {
    switch (load.kind) {
      case "faceForce":
        addForces(faceForceLoads(mesh, load.faces, load.total))
        break
      case "pressure":
        addForces(pressureLoads(mesh, load.faces, load.value))
        break
      case "gravity":
        gravity = add(gravity ?? [0, 0, 0], load.accel)
        break
      case "bearing": {
        const forces = bearingLoads(mesh, load.faces, load.total, load.axis)
        if (forces === undefined) return { problem: { kind: "bearingFacesMissLoad", load: index } }
        addForces(forces)
        break
      }
      case "remote": {
        const forces = remoteLoads(
          mesh,
          load.faces,
          load.total,
          load.point,
          load.moment ?? [0, 0, 0],
        )
        if (forces === undefined) return { problem: { kind: "degenerateRemote", load: index } }
        addForces(forces)
        break
      }
    }
  }
  const equivalentNodalForces: NodalForces = new Map(nodalForces)
  if (gravity !== undefined) {
    for (const [node, f] of bodyForceLoads(mesh, scale(gravity, density))) {
      accumulate(equivalentNodalForces, node, f)
    }
  }
  return {
    nodalForces,
    gravity,
    equivalentNodalForces,
    appliedTotal: sumForces(equivalentNodalForces),
  }
}
