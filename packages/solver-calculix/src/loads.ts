import { type NodalForces, accumulate, nodeAt } from "./faces.ts"
import { add, cross, dot, scale } from "./math.ts"
import type { DeckPart } from "./parts/types.ts"
import type { SolverMesh, Vec3 } from "./types.ts"

/*
 * Every load part's forces merged into what the deck writes, plus ccx's own equivalent of the
 * body acceleration, for the reactions and the equilibrium check.
 */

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
    const li = (i: 0 | 1 | 2 | 3): number => L[i]
    const n = [...L.map((x) => x * (2 * x - 1)), ...TET_EDGES.map(([i, j]) => 4 * li(i) * li(j))]
    const grads: Vec3[] = [
      ...L.map((x, i) => scale(dl(i), 4 * x - 1)),
      ...TET_EDGES.map(([i, j]) => scale(add(scale(dl(i), li(j)), scale(dl(j), li(i))), 4)),
    ]
    return { n, grads, w: 1 / 24 }
  })
})()

/**
 * Visit every integration point of every element with ccx's 4-point rule for C3D10: the element,
 * its ten node indices, the shape function values there and the point's volume weight. Exact for
 * a quadratic integrand, so a quadratic field's volume integral is exact.
 */
export const forEachVolumePoint = (
  mesh: SolverMesh,
  visit: (element: number, ids: readonly number[], n: readonly number[], dV: number) => void,
): void => {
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
      visit(e, ids, n, dot(cross(jr, js), jt) * w)
    }
  }
}

/**
 * Consistent nodal body forces ρ a ∫ N_i dV, integrated with the same 4-point rule ccx uses for
 * GRAV, so they equal ccx's own load vector (corner shares are negative, as for any C3D10).
 */
const bodyForceLoads = (
  mesh: SolverMesh,
  acceleration: Vec3,
  densityOf: (e: number) => number,
): NodalForces => {
  const forces: NodalForces = new Map()
  forEachVolumePoint(mesh, (e, ids, n, dV) => {
    const forcePerVolume = scale(acceleration, densityOf(e))
    ids.forEach((node, k) => accumulate(forces, node, scale(forcePerVolume, (n[k] ?? 0) * dV)))
  })
  return forces
}

const sumForces = (forces: NodalForces): Vec3 => {
  let total: Vec3 = [0, 0, 0]
  for (const f of forces.values()) total = add(total, f)
  return total
}

/** What the deck needs for the loads, plus their nodal equivalent. */
export interface CompiledLoads {
  /**
   * Written as *CLOAD: every surface load, pressure included, as exact consistent nodal forces,
   * summed over the parts.
   */
  readonly nodalForces: NodalForces
  /** Written as *DLOAD GRAV (mm/s²): every part's acceleration, summed. */
  readonly gravity: Vec3 | undefined
  /**
   * Every load as consistent nodal forces (the CLOADs plus ccx's own equivalent of GRAV). ccx
   * prints RF as the internal force, which includes loads acting on supported nodes; subtracting
   * these gives the true reaction.
   */
  readonly equivalentNodalForces: NodalForces
  readonly appliedTotal: Vec3
}

export const compileLoads = (
  mesh: SolverMesh,
  parts: readonly DeckPart[],
  /** Element `e`'s density, tonne/mm³ (`densityOf` in materials.ts). */
  densityOf: (e: number) => number,
): CompiledLoads => {
  const nodalForces: NodalForces = new Map()
  let gravity: Vec3 | undefined
  for (const part of parts) {
    for (const [node, f] of part.nodalForces ?? []) accumulate(nodalForces, node, f)
    if (part.acceleration !== undefined) gravity = add(gravity ?? [0, 0, 0], part.acceleration)
  }
  const equivalentNodalForces: NodalForces = new Map(nodalForces)
  if (gravity !== undefined) {
    for (const [node, f] of bodyForceLoads(mesh, gravity, densityOf)) {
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
