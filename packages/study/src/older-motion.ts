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
import { verdictBeforeStudy } from "./mesh-study"
import { unjudged } from "./standards"
import { VERDICT_PASS, passingVerdict, trustedVerdict } from "./verdict"

/*
 * A run kept by an older Loadpath may say a part holds that moves too far to judge, or whose
 * quality checks failed. When it is read back, its motion is worked out from its own displacement
 * and its pass judged again. The file it was read from stays as it is.
 */

/** The part and settings a kept run solved. */
interface SolvedPart {
  readonly analysis: AnalysisSettings
  /** The bounding-box diagonal, mm; null when the part is not loaded. */
  readonly partSize: number | null
}

const motionOf = ({ analysis, partSize }: SolvedPart): SummaryTable<Motion | null> => {
  const small = (r: StaticResults) =>
    r.peaks.displacement.value === null || partSize === null
      ? null
      : smallMotion(r.peaks.displacement.value, partSize)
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
const withMotion = (summary: ResultSummary, solved: SolvedPart): ResultSummary => {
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

/** The standards' record of the verdict before them, judged by the badge it had then. */
const trustedBefore = (summary: ResultSummary): Pick<ResultSummary, "standards"> => {
  const { verdict, quality, standards } = summary
  if (standards?.state !== "applied") return {}
  const { before } = standards
  const { outcome, headline, pass, notes } = trustedVerdict(
    { ...verdict, ...before },
    { ...quality, badge: before.badge },
  )
  return { standards: { ...standards, before: { ...before, outcome, headline, pass, notes } } }
}

/** A kept summary as this Loadpath would say it. Every reader of kept runs goes through here. */
export const judgedAgain = (summary: ResultSummary, solved: SolvedPart): ResultSummary => {
  const moved = withMotion(summary, solved)
  return {
    ...moved,
    ...trustedBefore(moved),
    ...verdictBeforeStudy(unjudged(moved)),
    verdict: trustedVerdict(moved.verdict, moved.quality),
  }
}

/** Whether a kept run's verdict waits only for its part, to say how far it moved. */
export const needsItsPart = ({ verdict, quality }: ResultSummary): boolean =>
  verdict.headline === UNKNOWN_MOTION && quality.badge !== "red"
