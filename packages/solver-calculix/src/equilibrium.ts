import { Brand } from "effect"
import type { SolveResult, Vec3 } from "./types.ts"

/*
 * Static equilibrium of a solved model: the applied loads plus the support reactions must sum to
 * zero force and zero moment. Each residual is a fraction of a scale built from magnitudes, which
 * cannot cancel: a self-balanced load set (a torque, opposing pressures) has a net force of
 * rounding noise, so dividing by it would turn a correct result into a huge "error".
 */

/** A non-negative size that is zero only when nothing is loaded; the only accepted denominator. */
export type Scale = number & Brand.Brand<"Scale">
/** Only forceScale and momentScale make one. */
const asScale = Brand.nominal<Scale>()

/** One force and the point it acts at. */
export interface PointForce {
  readonly at: Vec3
  readonly force: Vec3
}

export interface Balance {
  /** |Σ F| / force scale. */
  readonly force: number
  /** |Σ (x − centroid) × F| / (force scale × bounding-box diagonal). */
  readonly moment: number
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])

/**
 * The force scale: the larger of Σ|applied| and Σ|reaction| (sums of magnitudes, never the
 * magnitude of a sum).
 */
export const forceScale = (
  applied: readonly PointForce[],
  reactions: readonly PointForce[],
): Scale => {
  const total = (forces: readonly PointForce[]) => forces.reduce((s, f) => s + norm(f.force), 0)
  return asScale(Math.max(total(applied), total(reactions)))
}

/** The moment scale: a force scale times a lever arm (the model's size). */
export const momentScale = (force: Scale, length: number): Scale =>
  asScale(force * Math.abs(length))

/** |residual| / scale; 0 when the scale is 0 (no load and no reaction: nothing to balance). */
export const relativeResidual = (residual: Vec3, scale: Scale): number =>
  scale > 0 ? norm(residual) / scale : 0

/** Centroid of the node cloud and the diagonal of its bounding box. */
const extent = (nodes: Float64Array): { readonly centroid: Vec3; readonly diagonal: number } => {
  const count = nodes.length / 3
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  const sum = [0, 0, 0]
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const x = nodes[3 * i + k] ?? 0
      lo[k] = Math.min(lo[k] ?? x, x)
      hi[k] = Math.max(hi[k] ?? x, x)
      sum[k] = (sum[k] ?? 0) + x
    }
  }
  if (count === 0) return { centroid: [0, 0, 0], diagonal: 0 }
  const centroid: Vec3 = [(sum[0] ?? 0) / count, (sum[1] ?? 0) / count, (sum[2] ?? 0) / count]
  const diagonal = Math.hypot(
    (hi[0] ?? 0) - (lo[0] ?? 0),
    (hi[1] ?? 0) - (lo[1] ?? 0),
    (hi[2] ?? 0) - (lo[2] ?? 0),
  )
  return { centroid, diagonal }
}

/** Force and moment balance of the applied loads and reactions on a model with these nodes (xyz). */
export const balance = (
  nodes: Float64Array,
  applied: readonly PointForce[],
  reactions: readonly PointForce[],
): Balance => {
  const { centroid, diagonal } = extent(nodes)
  const all = [...applied, ...reactions]
  const netForce = all.reduce<Vec3>((s, f) => add(s, f.force), [0, 0, 0])
  const netMoment = all.reduce<Vec3>(
    (s, f) => add(s, cross(sub(f.at, centroid), f.force)),
    [0, 0, 0],
  )
  const scale = forceScale(applied, reactions)
  return {
    force: relativeResidual(netForce, scale),
    moment: relativeResidual(netMoment, momentScale(scale, diagonal)),
  }
}

const pointForces = (nodes: Float64Array, forces: ReadonlyMap<number, Vec3>): PointForce[] =>
  [...forces].map(([n, force]) => ({
    at: [nodes[3 * n] ?? 0, nodes[3 * n + 1] ?? 0, nodes[3 * n + 2] ?? 0],
    force,
  }))

/** Balance of a solution's nodal loads and nodal reactions on a mesh with these nodes (xyz). */
export const resultBalance = (
  nodes: Float64Array,
  result: Pick<SolveResult, "nodalLoads" | "nodalReactions">,
): Balance =>
  balance(nodes, pointForces(nodes, result.nodalLoads), pointForces(nodes, result.nodalReactions))
