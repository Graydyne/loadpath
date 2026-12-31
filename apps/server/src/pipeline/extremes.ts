import type { Vec3 } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { nodeAt } from "./regions.ts"
import { firstPlaceOf } from "./settled.ts"

/*
 * The extremes of every result field, found once per run and read by every surface that shows
 * a number: the summary's peaks and Min locations, the snapshot's field ranges (the UI legend)
 * and, through the same skin vertices and trusted mask, the rendered Max/Min callouts. They are
 * taken over the surface nodes, the only place a picture or a person can point at, and stress
 * fields (von Mises, principal, safety factor, the error indicator) over trusted nodes only: a
 * value inside an excluded singular region is not a real stress.
 */

export interface Extreme {
  /** Global mesh node index. */
  readonly node: number
  readonly value: number
  readonly at: Vec3
}

export interface Span {
  readonly min: Extreme
  readonly max: Extreme
}

export interface Extremes {
  /** Null when no surface node is trusted (every hot spot is a singularity). */
  readonly vonMises: Span | null
  /** Magnitude; every surface node counts. */
  readonly displacement: Span | null
  /** Null without a yield strength, or when no surface node is trusted. */
  readonly safetyFactor: Span | null
  /** Smallest and largest principal stress component over trusted surface nodes. */
  readonly principal: readonly [number, number] | null
  /** Element (unaveraged) von Mises over trusted surface nodes. */
  readonly vonMisesElement: Span | null
  /** The error indicator over trusted surface nodes: its max is where the mesh is too coarse. */
  readonly error: Span | null
  /** Equivalent plastic strain over trusted surface nodes; null without plasticity. */
  readonly plasticStrain: Span | null
}

/** Unique node indices of a mesh's outer skin (corner and midside nodes). */
export const surfaceNodes = (mesh: VolumeMesh): Uint32Array =>
  Uint32Array.from(new Set(mesh.surfaceTriangles))

/**
 * Min and max of a per-node field over `nodes`, keeping only nodes `mask` marks 1. Where several
 * places read the same but for the solver's rounding, the first by place is named.
 */
export const spanOver = (
  mesh: VolumeMesh,
  values: Float64Array,
  nodes: ArrayLike<number>,
  mask?: Uint8Array,
): Span | null => {
  let lo = -1
  let hi = -1
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i] ?? 0
    if (mask !== undefined && mask[n] !== 1) continue
    const v = values[n] ?? 0
    if (lo < 0 || v < (values[lo] ?? 0)) lo = n
    if (hi < 0 || v > (values[hi] ?? 0)) hi = n
  }
  if (lo < 0 || hi < 0) return null
  const kept = Array.from(nodes).filter((n) => mask === undefined || mask[n] === 1)
  const extreme = (found: number): Extreme => {
    const node = firstPlaceOf(mesh, values, kept, found)
    return { node, value: values[found] ?? 0, at: nodeAt(mesh, node) }
  }
  return { min: extreme(lo), max: extreme(hi) }
}

export interface ExtremesInput {
  readonly mesh: VolumeMesh
  /** Global indices of the surface nodes. */
  readonly surface: ArrayLike<number>
  /** 1 per node outside every excluded singular region. */
  readonly trusted: Uint8Array
  readonly vonMises: Float64Array
  readonly displacementMagnitude: Float64Array
  readonly safetyFactor: Float64Array | null
  /** σ1 σ2 σ3 per node. */
  readonly principal: Float64Array
  readonly vonMisesElement: Float64Array
  readonly error: Float64Array
  /** Null without plasticity. */
  readonly plasticStrain: Float64Array | null
}

export const resultExtremes = (input: ExtremesInput): Extremes => {
  const { mesh, surface, trusted } = input
  let pLo = Infinity
  let pHi = -Infinity
  for (let i = 0; i < surface.length; i++) {
    const n = surface[i] ?? 0
    if (trusted[n] !== 1) continue
    for (let k = 0; k < 3; k++) {
      const v = input.principal[3 * n + k] ?? 0
      pLo = Math.min(pLo, v)
      pHi = Math.max(pHi, v)
    }
  }
  return {
    vonMises: spanOver(mesh, input.vonMises, surface, trusted),
    displacement: spanOver(mesh, input.displacementMagnitude, surface),
    safetyFactor:
      input.safetyFactor === null ? null : spanOver(mesh, input.safetyFactor, surface, trusted),
    principal: pLo <= pHi ? [pLo, pHi] : null,
    vonMisesElement: spanOver(mesh, input.vonMisesElement, surface, trusted),
    error: spanOver(mesh, input.error, surface, trusted),
    plasticStrain:
      input.plasticStrain === null ? null : spanOver(mesh, input.plasticStrain, surface, trusted),
  }
}
