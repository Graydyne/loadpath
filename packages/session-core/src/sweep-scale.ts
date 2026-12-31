import {
  type ResultSummary,
  type SweepRow,
  metricsOf,
  unreliableBecause,
  scaledMotion,
  staticResultsOf,
  stressCriteriaOf,
  sweepRow,
} from "@loadpath/contracts"
import {
  SAFETY_FACTOR_CAP,
  type Study,
  loadScale,
  soleMaterial,
  trustedVerdict,
  verdictOf,
} from "@loadpath/study"

/*
 * A sweep row made without solving: the study's own up-to-date run for the value it already has,
 * or, where `loadScale` says the response is a multiple of a solved one, that run scaled.
 */

/** A run already made for one value of the sweep: the study it solved and its summary. */
export interface SolvedValue {
  readonly value: string | number
  readonly study: Study
  readonly summary: ResultSummary
}

/**
 * `variant`'s row from `solved`, or null when it must be solved. Stresses and displacements
 * scale by k and the safety factor by 1/k; badge and singularities stay (their checks compare
 * ratios); the verdict is judged again on the scaled numbers.
 */
export const rowFrom = (
  value: string | number,
  variant: Study,
  solved: SolvedValue,
): SweepRow | null => {
  const k = loadScale(solved.study, variant)
  const results = staticResultsOf(solved.summary)
  const criteria = stressCriteriaOf(variant.analysis)
  // One material only: with several, the verdict names a body this row cannot see.
  const material = soleMaterial(variant)
  if (k === null || results === null || criteria === null || material === null) return null
  if (solved.summary.status === "refused") return null
  const before = results.peaks.safetyFactor.min
  // At the cap the field says "unstressed", not a number that scales.
  if (before !== null && !(before < SAFETY_FACTOR_CAP)) return null
  if (k === 1) return sweepRow(value, solved.summary, { kind: "reused" })
  const minSf = before === null ? null : Math.min(before / k, SAFETY_FACTOR_CAP)
  const peak = results.peaks.vonMises.value === null ? null : results.peaks.vonMises.value * k
  const moved = results.peaks.displacement.value
  const { motion } = solved.summary.verdict
  // A run kept without its motion cannot say whether the scaled motion is still small: solve it.
  if (moved === null || motion === null) return null
  const displacement = moved * k
  const verdict = verdictOf({
    criteria,
    minSf,
    displacement,
    motion: scaledMotion(motion, k),
    peakVonMises: peak,
    material: material.properties,
  })
  const { quality } = solved.summary
  const said = trustedVerdict({ ...solved.summary.verdict, ...verdict }, quality)
  const metrics = metricsOf(solved.summary)
  return {
    value,
    ok: true,
    metrics: {
      ...metrics,
      pass: said.pass,
      minSafetyFactor: minSf,
      peakVonMises: metrics.peakVonMises === null ? null : peak,
      maxDisplacement: displacement,
      unreliable: unreliableBecause(quality, said.motion),
    },
    headline: said.headline,
    basis: { kind: "scaled", from: solved.value, factor: k },
  }
}
