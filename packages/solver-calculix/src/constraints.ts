import { nodeAt } from "./faces.ts"
import { cross, dot, norm, scale, sub, symmetricEigen, unit } from "./math.ts"
import type { DeckPart } from "./parts/types.ts"
import type { SolverMesh, Vec3 } from "./types.ts"

/** One homogeneous constraint on a node: c · u = 0. */
type Row = [number, number, number]

/** Rounding noise below the rank tolerance is a zero. */
const tidy = (x: number): number => (Math.abs(x) < RANK_EPS ? 0 : x)
type Dof = 0 | 1 | 2

/** ccx: `*BOUNDARY` for single-dof rows, `*EQUATION` (first term dependent) for the rest. */
export interface CompiledConstraints {
  readonly spc: readonly { readonly node: number; readonly dof: 1 | 2 | 3 }[]
  readonly equations: readonly {
    readonly node: number
    readonly terms: readonly { dof: 1 | 2 | 3; coef: number }[]
  }[]
  /**
   * Every support row as given (a unit vector) with its node, for the rigid-body check. Not the
   * reduced rows: those are scaled to put 1 on a pivot, and the check needs comparable rows.
   */
  readonly rows: readonly { readonly node: number; readonly row: Vec3 }[]
}

/** Relative size below which a remainder counts as zero (rows enter as unit vectors). */
const RANK_EPS = 1e-9

/**
 * Reduce a node's unit constraint rows to reduced row echelon form. Each surviving row has a
 * distinct pivot dof with coefficient 1 and zeros on the other rows' pivots, so the pivots can be
 * the dependent dofs of `*EQUATION`s without conflicting with each other or with `*BOUNDARY` dofs
 * of the same node. Complete pivoting (largest remaining entry anywhere) keeps every coefficient
 * of order one; a near-zero entry is never divided by.
 */
const reduce = (rows: readonly Row[]): Row[] => {
  const m: Row[] = rows.map(([a, b, c]) => [a, b, c])
  const DOFS = [0, 1, 2] as const
  const used: Dof[] = []
  let r = 0
  while (r < m.length && used.length < 3) {
    let best: { i: number; col: Dof; size: number } = { i: -1, col: 0, size: 0 }
    for (let i = r; i < m.length; i++) {
      for (const col of DOFS) {
        const size = Math.abs(m[i]?.[col] ?? 0)
        if (!used.includes(col) && size > best.size) best = { i, col, size }
      }
    }
    // The rows are unit vectors, so this is relative: what is left is dependent on the pivots.
    if (best.size < RANK_EPS) break
    const [p] = m.splice(best.i, 1)
    if (p === undefined) break
    const lead = p[best.col]
    for (const k of DOFS) p[k] /= lead
    m.splice(r, 0, p)
    m.forEach((row, i) => {
      if (i === r) return
      const f = row[best.col]
      for (const k of DOFS) row[k] -= f * p[k]
    })
    used.push(best.col)
    r++
  }
  return m.slice(0, r).map(([a, b, c]): Row => [tidy(a), tidy(b), tidy(c)])
}

/** Every part's rows, reduced per node: rows of two supports on one node are reduced together. */
export const compileConstraints = (parts: readonly DeckPart[]): CompiledConstraints => {
  const byNode = new Map<number, Row[]>()
  for (const part of parts) {
    for (const { node, rows: held } of part.held ?? []) {
      const rows = byNode.get(node) ?? []
      for (const [a, b, c] of held) rows.push([a, b, c])
      byNode.set(node, rows)
    }
  }
  const spc: { node: number; dof: 1 | 2 | 3 }[] = []
  const equations: { node: number; terms: { dof: 1 | 2 | 3; coef: number }[] }[] = []
  const rows: { node: number; row: Vec3 }[] = []
  for (const [node, raw] of [...byNode.entries()].toSorted((a, b) => a[0] - b[0])) {
    for (const row of raw) rows.push({ node, row })
    for (const row of reduce(raw)) {
      const [x, y, z] = row
      const terms = [
        { dof: 1 as const, coef: x },
        { dof: 2 as const, coef: y },
        { dof: 3 as const, coef: z },
      ].filter((t) => t.coef !== 0)
      const [first] = terms
      if (terms.length === 1 && first !== undefined) spc.push({ node, dof: first.dof })
      else equations.push({ node, terms })
    }
  }
  return { spc, equations, rows }
}

/** Connected components of the mesh (elements sharing a node), as node -> component id. */
export const components = (
  mesh: SolverMesh,
  joins: readonly (readonly number[])[],
): { of: Int32Array; count: number } => {
  const n = mesh.nodes.length / 3
  const parent = new Int32Array(n).map((_, i) => i)
  const find = (i: number): number => {
    let r = i
    while ((parent[r] ?? r) !== r) r = parent[r] ?? r
    let j = i
    while ((parent[j] ?? j) !== r) {
      const next = parent[j] ?? j
      parent[j] = r
      j = next
    }
    return r
  }
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const root = find(mesh.elements[10 * e] ?? 0)
    for (let k = 1; k < 10; k++) {
      const other = find(mesh.elements[10 * e + k] ?? 0)
      if (other !== root) parent[other] = root
    }
  }
  for (const nodes of joins) {
    const [first] = nodes
    if (first === undefined) continue
    for (const node of nodes) {
      const [a, b] = [find(first), find(node)]
      if (a !== b) parent[b] = a
    }
  }
  const of = new Int32Array(n).fill(-1)
  const ids = new Map<number, number>()
  for (let e = 0; e < mesh.elements.length; e++) {
    const node = mesh.elements[e] ?? 0
    const root = find(node)
    let id = ids.get(root)
    if (id === undefined) {
      id = ids.size
      ids.set(root, id)
    }
    of[node] = id
  }
  return { of, count: ids.size }
}

export interface FreeMotion {
  readonly body: number
  readonly kind: "translation" | "rotation"
  readonly direction: Vec3
  /** Rotations: a point on the axis. */
  readonly through?: Vec3
}

const NULL_TOLERANCE = 1e-10

/**
 * Rigid-body motions the supports leave free, per connected body: elements sharing nodes, and the
 * node groups in `joins` (each tie's two sides) count as one body. A rigid motion
 * u(x) = t + ω × (x − x0) satisfies a constraint row c at node x when c·t + (r × c)·ω = 0,
 * r = x − x0. The body is held when those rows have rank 6.
 */
export const freeRigidMotions = (
  mesh: SolverMesh,
  constraints: CompiledConstraints,
  joins: readonly (readonly number[])[] = [],
): FreeMotion[] => {
  const { of, count } = components(mesh, joins)
  const n = mesh.nodes.length / 3
  const free: FreeMotion[] = []
  for (let body = 0; body < count; body++) {
    let lo: Vec3 = [Infinity, Infinity, Infinity]
    let hi: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < n; i++) {
      if (of[i] !== body) continue
      const x = nodeAt(mesh, i)
      lo = [Math.min(lo[0], x[0]), Math.min(lo[1], x[1]), Math.min(lo[2], x[2])]
      hi = [Math.max(hi[0], x[0]), Math.max(hi[1], x[1]), Math.max(hi[2], x[2])]
    }
    const x0 = scale([lo[0] + hi[0], lo[1] + hi[1], lo[2] + hi[2]], 0.5)
    const size = Math.max(norm(sub(hi, lo)), 1e-12)
    const gram = Array.from({ length: 36 }, () => 0)
    for (const { node, row } of constraints.rows) {
      if (of[node] !== body) continue
      const r = scale(sub(nodeAt(mesh, node), x0), 1 / size)
      const a = [...row, ...cross(r, row)]
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++)
          gram[6 * i + j] = (gram[6 * i + j] ?? 0) + (a[i] ?? 0) * (a[j] ?? 0)
      }
    }
    const { values, vectors } = symmetricEigen(gram, 6)
    const largest = Math.max(...values.map(Math.abs))
    values.forEach((value, k) => {
      if (largest > 0 && value > NULL_TOLERANCE * largest) return
      const v = vectors[k] ?? []
      const t: Vec3 = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0]
      const w: Vec3 = scale([v[3] ?? 0, v[4] ?? 0, v[5] ?? 0], 1 / size)
      if (norm(w) * size < 1e-6 * norm(t)) {
        free.push({ body, kind: "translation", direction: unit(t) })
      } else {
        // Points on the instantaneous axis move only along it: x = x0 + (ω × t) / |ω|².
        free.push({
          body,
          kind: "rotation",
          direction: unit(w),
          through: sub(x0, scale(cross(t, w), 1 / dot(w, w))),
        })
      }
    })
  }
  return free
}
