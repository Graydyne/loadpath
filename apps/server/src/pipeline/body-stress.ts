import { type MeshMaterials, materialOfElement } from "./body-materials.ts"
import { SAFETY_FACTOR_CAP, safetyFactorOf } from "@loadpath/study"
import { safetyFactorField } from "./fields.ts"
import { type RecoveryMesh, averagedStress, vonMisesOf } from "./stress-recovery.ts"
import type { Solved } from "./summary.ts"

/*
 * Stress judged body by body (assemblies spec 01). ccx averages nodal stress over every element
 * at a node, across bodies, which smears the jump where steel meets aluminium. With more than one
 * material Loadpath averages each body's own element stress within that body, so a node on an
 * interface has one value per body, and each body's safety factor uses its own yield.
 */

/** One body's stress: its peak over the trusted nodes, and the least safety factor it gives. */
export interface BodyPeak {
  readonly vonMises: number | null
  readonly safetyFactor: number | null
}

/**
 * Each body's own stress, for a part of two or more materials: what a probe, a list or the skin
 * reads on a node where two bodies meet, so each side keeps its own value.
 */
export interface BodyFields {
  /** Per mesh body, per node: that body's own von Mises, MPa; NaN on nodes it does not touch. */
  readonly vonMises: readonly Float64Array[]
  /** Per mesh body: its yield strength, MPa, or null. */
  readonly yields: readonly (number | null)[]
}

interface BodyStress {
  /** Per node, the largest over the bodies there of that body's own von Mises, MPa. */
  readonly vonMises: Float64Array
  /** Per node, the least over the bodies there of their yield over their stress; null when no body has a yield. */
  readonly safetyFactor: Float64Array | null
  /** Per mesh body (the index `elementBody` holds). */
  readonly peaks: readonly BodyPeak[]
  readonly fields: BodyFields
}

const STRESS = 6

/**
 * Each body's stress from the integration-point stress, for a mesh of two or more materials.
 * `trusted` (per node, 1 = trusted) limits which nodes count toward each body's peak.
 */
const bodyStress = (
  mesh: RecoveryMesh,
  integrationStress: Float64Array,
  materials: MeshMaterials,
  trusted: Uint8Array,
): BodyStress => {
  const nodeCount = mesh.nodes.length / 3
  const elementCount = mesh.elements.length / 10
  const governing = new Float64Array(nodeCount)
  const anyYield = materials.table.some((m) => m.properties.yield !== null)
  const least = anyYield ? new Float64Array(nodeCount).fill(Number.POSITIVE_INFINITY) : null
  const material = materialOfElement(materials)
  const own: Float64Array[] = []
  const yields: (number | null)[] = []
  const peaks = materials.ofBody.map((_, body): BodyPeak => {
    const field = new Float64Array(nodeCount).fill(Number.NaN)
    own.push(field)
    yields.push(null)
    const inBody = (e: number) => materials.elementBody[e] === body
    // The nodes this body's elements touch: a body's stress is only defined on its own nodes.
    const touched = new Uint8Array(nodeCount)
    let first = -1
    for (let e = 0; e < elementCount; e++) {
      if (!inBody(e)) continue
      if (first < 0) first = e
      for (let j = 0; j < 10; j++) touched[mesh.elements[10 * e + j] ?? 0] = 1
    }
    if (first < 0) return { vonMises: null, safetyFactor: null }
    const strength = material(first).properties.yield
    yields[body] = strength
    const stress = averagedStress(mesh, integrationStress, inBody)
    let peak: number | null = null
    for (let n = 0; n < nodeCount; n++) {
      if (touched[n] !== 1) continue
      const s = vonMisesOf(stress, STRESS * n)
      field[n] = s
      governing[n] = Math.max(governing[n] ?? 0, s)
      if (least !== null && strength !== null)
        least[n] = Math.min(least[n] ?? Number.POSITIVE_INFINITY, safetyFactorOf(strength, s))
      if (trusted[n] === 1 && (peak === null || s > peak)) peak = s
    }
    return {
      vonMises: peak,
      safetyFactor: peak === null || strength === null ? null : safetyFactorOf(strength, peak),
    }
  })
  return {
    vonMises: governing,
    // A node only bodies without a yield touch has no safety factor of its own: the cap, unstressed.
    safetyFactor:
      least === null ? null : least.map((sf) => (Number.isFinite(sf) ? sf : SAFETY_FACTOR_CAP)),
    peaks,
    fields: { vonMises: own, yields },
  }
}

/** The run's stress fields: ccx's for one material, each body's own for more; peaks per body. */
export const stressOf = (
  solved: Pick<Solved, "mesh" | "result" | "materials">,
  trusted: Uint8Array,
): {
  readonly vonMises: Float64Array
  readonly safetyFactor: Float64Array | null
  /** Null for a single body. */
  readonly peaks: readonly BodyPeak[] | null
  /** Each body's own stress; null for one material, where every body reads the shared field. */
  readonly bodies: BodyFields | null
} => {
  const { materials, mesh, result } = solved
  const byBody =
    materials.ofBody.length > 1
      ? bodyStress(mesh, result.integrationStress, materials, trusted)
      : null
  if (byBody !== null && materials.table.length > 1)
    return {
      vonMises: byBody.vonMises,
      safetyFactor: byBody.safetyFactor,
      peaks: byBody.peaks,
      bodies: byBody.fields,
    }
  const strength = materials.table[0].properties.yield
  return {
    vonMises: result.vonMises,
    safetyFactor: strength === null ? null : safetyFactorField(result.vonMises, strength),
    peaks: byBody?.peaks ?? null,
    bodies: null,
  }
}
