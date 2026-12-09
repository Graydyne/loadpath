import type { BodyId } from "@loadpath/contracts"
import type { ReadyStudy } from "@loadpath/session-core"
import { type Material, bodyWords } from "@loadpath/study"
import type { BodyPeak } from "./body-stress.ts"

/*
 * An assembly's bodies in the summary (assemblies spec 01): each body's peak and safety factor,
 * and which body governs the verdict.
 */

export interface BodyRow {
  readonly handle: string
  readonly words: string
  readonly material: Material
  readonly peak: BodyPeak
}

/** Each body with its peak, in the part's body order; null for a single body. */
export const bodyRows = (
  ready: ReadyStudy,
  meshBodies: readonly BodyId[],
  peaks: readonly BodyPeak[] | null,
): readonly BodyRow[] | null => {
  if (peaks === null) return null
  return ready.bodies.map(({ body, material }) => ({
    handle: body.handle,
    words: bodyWords(ready.geometry, body.id),
    material,
    peak: peaks[meshBodies.indexOf(body.id)] ?? { vonMises: null, safetyFactor: null },
  }))
}

/**
 * The body the verdict speaks of: the least safety factor, or the highest stress when no body
 * has a safety factor.
 */
export const governingRow = (rows: readonly BodyRow[]): BodyRow | null => {
  const judged = rows.filter((r) => r.peak.safetyFactor !== null)
  const pool = judged.length > 0 ? judged : rows.filter((r) => r.peak.vonMises !== null)
  return pool.reduce<BodyRow | null>((best, r) => {
    if (best === null) return r
    return judged.length > 0
      ? (r.peak.safetyFactor ?? Infinity) < (best.peak.safetyFactor ?? Infinity)
        ? r
        : best
      : (r.peak.vonMises ?? 0) > (best.peak.vonMises ?? 0)
        ? r
        : best
  }, null)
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
