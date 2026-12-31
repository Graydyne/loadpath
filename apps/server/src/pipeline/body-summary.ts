import type { BodyId } from "@loadpath/contracts"
import type { ReadyStudy } from "@loadpath/session-core"
import { type Material, bodyWords } from "@loadpath/study"
import type { BodyPeak } from "./body-stress.ts"
import { readTheSame } from "./settled.ts"

/*
 * An assembly's bodies in the summary (assemblies spec 01): each body's peak and safety factor,
 * and which body governs the verdict.
 */

export interface BodyRow {
  readonly handle: string
  readonly words: string
  readonly material: Material
  readonly peak: BodyPeak
  /** Whether the weakest place of the part, the one the summary names, is on this body. */
  readonly holdsWeakest: boolean
}

/** Each body with its peak, in the part's body order; null for a single body. */
export const bodyRows = (
  ready: ReadyStudy,
  meshBodies: readonly BodyId[],
  peaks: readonly BodyPeak[] | null,
  /** The mesh bodies at the part's weakest place. */
  weakest: readonly number[],
): readonly BodyRow[] | null => {
  if (peaks === null) return null
  return ready.bodies.map(({ body, material }) => ({
    handle: body.handle,
    words: bodyWords(ready.geometry, body.id),
    material,
    peak: peaks[meshBodies.indexOf(body.id)] ?? { vonMises: null, safetyFactor: null },
    holdsWeakest: weakest.includes(meshBodies.indexOf(body.id)),
  }))
}

/**
 * The body the verdict speaks of: the least safety factor, or the highest stress when no body
 * has a safety factor. Of bodies that read the same, the one with the place the summary names.
 */
export const governingRow = (rows: readonly BodyRow[]): BodyRow | null => {
  const factors = rows.some((r) => r.peak.safetyFactor !== null)
  /** Higher is nearer to failing. */
  const demand = ({ peak }: BodyRow): number =>
    factors ? 1 / (peak.safetyFactor ?? Infinity) : (peak.vonMises ?? 0)
  const pool = rows.filter((r) => (factors ? r.peak.safetyFactor : r.peak.vonMises) !== null)
  const [first, ...rest] = pool
  if (first === undefined) return null
  const worst = rest.reduce((w, r) => (demand(r) > demand(w) ? r : w), first)
  return pool.find((r) => r.holdsWeakest && readTheSame(demand(r), demand(worst))) ?? worst
}

/** The rows as the summary keeps them. */
export const summaryBodies = (rows: readonly BodyRow[]) =>
  rows.map((r) => ({
    body: r.handle,
    name: r.words,
    material: r.material.properties.name,
    peakVonMises: r.peak.vonMises,
    minSafetyFactor: r.peak.safetyFactor,
  }))
