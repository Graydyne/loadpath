import type { SolverMesh, Vec3 } from "../src/index.ts"

const CORNERS: readonly Vec3[] = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
/** CalculiX C3D10 midside order: edges 1-2, 2-3, 3-1, 1-4, 2-4, 3-4. */
const EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
] as const

/**
 * One C3D10 on the unit corner points. `move` shifts nodes by slot (0-9) from their straight-sided
 * positions, to curve a face or fold the element.
 */
export const oneTet = (move: Readonly<Record<number, Vec3>> = {}): SolverMesh => {
  const corner = (i: number): Vec3 => CORNERS[i] ?? [NaN, NaN, NaN]
  const straight: Vec3[] = [
    ...CORNERS,
    ...EDGES.map(([a, b]): Vec3 => {
      const [p, q] = [corner(a), corner(b)]
      return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]
    }),
  ]
  const nodes = straight.map((x, slot): Vec3 => {
    const d = move[slot] ?? [0, 0, 0]
    return [x[0] + d[0], x[1] + d[1], x[2] + d[2]]
  })
  return {
    nodes: Float64Array.from(nodes.flat()),
    elements: Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
  }
}

/** Corner and midside slots of face F1 (1-2-3, the z = 0 face). */
export const F1_NODES = [0, 1, 2, 4, 5, 6]
