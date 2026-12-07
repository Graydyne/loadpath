/** A box of quadratic tets (C3D10 node order), the shape of a solved volume mesh. */
export interface TetBox {
  /** xyz per node. */
  readonly positions: Float32Array
  /** 10 nodes per element. */
  readonly elements: Uint32Array
}

/** Each cube cell as six tets round its main diagonal (corner 0 to corner 6). */
const KUHN: readonly (readonly [number, number, number, number])[] = [
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
  [0, 5, 1, 6],
]

/** Edges of a tet in C3D10 order after the corners: 12 23 31 14 24 34. */
const EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
] as const

/** An axis-aligned box from `min` to `max`, `n` cells along each side. */
export function tetBox(min: readonly number[], max: readonly number[], n: number): TetBox {
  const pos: number[] = []
  const key = new Map<string, number>()
  const node = (x: number, y: number, z: number) => {
    const k = `${x.toFixed(6)},${y.toFixed(6)},${z.toFixed(6)}`
    const hit = key.get(k)
    if (hit !== undefined) return hit
    key.set(k, pos.length / 3)
    pos.push(x, y, z)
    return pos.length / 3 - 1
  }
  const at = (i: number) => [pos[i * 3] ?? 0, pos[i * 3 + 1] ?? 0, pos[i * 3 + 2] ?? 0] as const
  const elements: number[] = []
  const step = [0, 1, 2].map((c) => ((max[c] ?? 0) - (min[c] ?? 0)) / n)
  for (let k = 0; k < n; k++)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x0 = (min[0] ?? 0) + i * (step[0] ?? 0)
        const y0 = (min[1] ?? 0) + j * (step[1] ?? 0)
        const z0 = (min[2] ?? 0) + k * (step[2] ?? 0)
        const [dx, dy, dz] = [step[0] ?? 0, step[1] ?? 0, step[2] ?? 0]
        const c = [
          node(x0, y0, z0),
          node(x0 + dx, y0, z0),
          node(x0 + dx, y0 + dy, z0),
          node(x0, y0 + dy, z0),
          node(x0, y0, z0 + dz),
          node(x0 + dx, y0, z0 + dz),
          node(x0 + dx, y0 + dy, z0 + dz),
          node(x0, y0 + dy, z0 + dz),
        ]
        for (const tet of KUHN) {
          const corners = tet.map((t) => c[t] ?? 0)
          const mids = EDGES.map(([a, b]) => {
            const pa = at(corners[a] ?? 0)
            const pb = at(corners[b] ?? 0)
            return node((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2, (pa[2] + pb[2]) / 2)
          })
          for (const id of [...corners, ...mids]) elements.push(id)
        }
      }
  return { positions: Float32Array.from(pos), elements: Uint32Array.from(elements) }
}

/** A field on the nodes from a function of position. */
export const nodalField = (box: TetBox, f: (x: number, y: number, z: number) => number) =>
  Float32Array.from({ length: box.positions.length / 3 }, (_, i) =>
    f(box.positions[i * 3] ?? 0, box.positions[i * 3 + 1] ?? 0, box.positions[i * 3 + 2] ?? 0),
  )

/** The box's outer surface: tet corner faces used once, wound outward. */
export function skinOf(box: TetBox): { positions: Float32Array; indices: Uint32Array } {
  const faces = new Map<string, { tri: [number, number, number]; count: number }>()
  const p = (i: number) =>
    [
      box.positions[i * 3] ?? 0,
      box.positions[i * 3 + 1] ?? 0,
      box.positions[i * 3 + 2] ?? 0,
    ] as const
  for (let e = 0; e < box.elements.length / 10; e++) {
    const c = [0, 1, 2, 3].map((k) => box.elements[e * 10 + k] ?? 0)
    for (const [a, b, d, opposite] of [
      [0, 1, 2, 3],
      [0, 1, 3, 2],
      [0, 2, 3, 1],
      [1, 2, 3, 0],
    ] as const) {
      let tri: [number, number, number] = [c[a] ?? 0, c[b] ?? 0, c[d] ?? 0]
      const [pa, pb, pc, po] = [p(tri[0]), p(tri[1]), p(tri[2]), p(c[opposite] ?? 0)]
      const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
      const v = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
      const n = [
        (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
        (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
        (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
      ]
      const toward =
        (n[0] ?? 0) * (po[0] - pa[0]) +
        (n[1] ?? 0) * (po[1] - pa[1]) +
        (n[2] ?? 0) * (po[2] - pa[2])
      if (toward > 0) tri = [tri[0], tri[2], tri[1]]
      const key = [...tri].toSorted((x, y) => x - y).join(",")
      const hit = faces.get(key)
      if (hit) hit.count += 1
      else faces.set(key, { tri, count: 1 })
    }
  }
  const indices = [...faces.values()].filter((f) => f.count === 1).flatMap((f) => f.tri)
  return { positions: box.positions, indices: Uint32Array.from(indices) }
}
