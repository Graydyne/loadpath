import {
  type AnalysisSettings,
  type Motion,
  NO_MOTION,
  type ResultSummary,
  type StaticResults,
  type SummaryTable,
  type VerdictOutcome,
  matchSummary,
  scaledMotion,
  smallMotion,
} from "@loadpath/contracts"
import { dutyOf } from "./fatigue/evaluate"
import { VERDICT_PASS, passingVerdict } from "./verdict"

/*
 * A run kept before its verdict said how far the part moves may say a part holds that moves too
 * far to judge. When it is read back, its motion is worked out from its own displacement and its
 * pass judged again.
 */

/** The part and settings a kept run solved. */
interface SolvedPart {
  readonly analysis: AnalysisSettings
  /** The bounding-box diagonal, mm. */
  readonly partSize: number
}

const motionOf = ({ analysis, partSize }: SolvedPart): SummaryTable<Motion | null> => {
  const small = (r: StaticResults) =>
    r.peaks.displacement.value === null ? null : smallMotion(r.peaks.displacement.value, partSize)
  return {
    static: (s) => (s.nonlinear?.largeDeformation === true ? { kind: "large" } : small(s)),
    modal: () => NO_MOTION,
    // Only the reference load's stress was kept, not how far it moved the part.
    buckling: () => null,
    thermal: () => NO_MOTION,
    thermalStress: (s) => small(s.static),
    transientThermal: () => NO_MOTION,
    fatigue: (s) => {
      const motion = small(s.static)
      return motion === null || !("blocks" in analysis)
        ? null
        : scaledMotion(motion, Math.max(...dutyOf(analysis).blocks.map((b) => b.scale)))
    },
  }
}

const UNKNOWN_MOTION =
  "No verdict: this run was made before Loadpath checked how far the part moves. Run it again."

interface Said {
  readonly outcome: VerdictOutcome
  readonly headline: string
  readonly pass: boolean | null
}

/** What a kept verdict says once its motion is known; null: it was never kept. */
const saidAgain = (said: Said, motion: Motion | null): Said => {
  if (said.outcome === "belowStandard" || VERDICT_PASS[said.outcome] === true) {
    if (motion === null)
      return { outcome: "unchecked", headline: UNKNOWN_MOTION, pass: VERDICT_PASS.unchecked }
    const { outcome, headline, pass } = passingVerdict("holds", said.headline, motion)
    if (outcome === "unchecked") return { outcome, headline, pass }
  }
  return said
}

/** A kept summary with its motion, its pass judged by it; as it is when it was kept with one. */
export const withMotion = (summary: ResultSummary, solved: SolvedPart): ResultSummary => {
  const { verdict, standards } = summary
  if (verdict.motion !== null || verdict.outcome === "refused") return summary
  const motion = matchSummary(summary, motionOf(solved))
  return {
    ...summary,
    verdict: { ...verdict, ...saidAgain(verdict, motion), motion },
    ...(standards?.state === "applied"
      ? {
          standards: {
            ...standards,
            before: { ...standards.before, ...saidAgain(standards.before, motion) },
          },
        }
      : {}),
  }
}
