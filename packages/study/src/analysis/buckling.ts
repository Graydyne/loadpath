import { type CriteriaOf, type Motion, formatFactor, formatNumber } from "@loadpath/contracts"
import { VERDICT_PASS, passingVerdict } from "../verdict"
import type { ModalVerdict } from "./modal"

/*
 * The buckling study's verdict (docs/specs/study-types/03 §7). The factor is the elastic
 * bifurcation load of a perfect part: real parts buckle below it, and no knockdown is applied
 * yet, so every solved verdict says so. A factor below 1 buckles whatever the target.
 */

export interface BucklingVerdictInput {
  readonly criteria: Pick<CriteriaOf<"buckling">, "minLoadFactor">
  /** The lowest positive buckling factor. */
  readonly factor: number
  /** The static safety factor under the reference load (yield / trusted peak); null without one. */
  readonly yieldFactor: number | null
  /** Each load at the critical factor, in its own unit: "Force-1 must stay under 745 N". */
  readonly criticalLoads: readonly { readonly name: string; readonly value: string }[]
  /** How far the reference load moves the part: the factors are about its undeformed shape. */
  readonly motion: Motion
}

export const NO_KNOCKDOWN =
  "No knockdown applied: real parts buckle below this factor (imperfections, residual stress). Use a larger target, or divide by a knockdown you trust."

const times = (f: number) => `${formatFactor(f)}×`

/** Buckling and yield within this ratio of each other interact (Merchant–Rankine). */
const INTERACTION_RATIO = 2

const yieldNotes = (factor: number, yieldFactor: number | null): string[] => {
  if (yieldFactor === null) return []
  if (yieldFactor < factor)
    return [
      `It yields at ${times(yieldFactor)} the load, before it buckles at ${times(factor)}, so strength governs and the buckling factor is optimistic.`,
    ]
  if (yieldFactor < INTERACTION_RATIO * factor) {
    const combined = 1 / (1 / factor + 1 / yieldFactor)
    return [
      `Buckling and yielding interact here: expect failure near ${times(combined)} the load (Merchant–Rankine estimate).`,
    ]
  }
  return []
}

export const bucklingVerdictOf = ({
  criteria,
  factor,
  yieldFactor,
  criticalLoads,
  motion,
}: BucklingVerdictInput): ModalVerdict => {
  const notes = [NO_KNOCKDOWN, ...yieldNotes(factor, yieldFactor)]
  if (factor < 1) {
    const limits = criticalLoads.map((l) => `${l.name} must stay under ${l.value}`).join("; ")
    return {
      outcome: "buckles",
      headline: `Buckles: at ${times(factor)} the load.${limits === "" ? "" : ` ${limits}.`}`,
      pass: VERDICT_PASS.buckles,
      motion,
      missed: [],
      notes,
    }
  }
  const target = criteria.minLoadFactor
  if (target === null)
    return {
      outcome: "unchecked",
      headline: `Buckles at ${times(factor)} the load. Set a minimum load factor to judge it.`,
      pass: VERDICT_PASS.unchecked,
      motion,
      missed: [],
      notes,
      fix: { cmd: "study.set", minLoadFactor: 3 },
    }
  // The target is a factor on the load, whatever the cause: yield first counts when it is lower.
  const yieldsFirst = yieldFactor !== null && yieldFactor < factor
  const judged = yieldsFirst ? yieldFactor : factor
  const what = yieldsFirst
    ? `yields at ${times(judged)} the load`
    : `buckles at ${times(factor)} the load`
  return judged >= target
    ? {
        ...passingVerdict(
          "holds",
          `Holds: ${what}, above the target of ${formatNumber(target)}.`,
          motion,
        ),
        notes,
      }
    : {
        outcome: "fails",
        headline: `Fails: ${what}, against a target of ${formatNumber(target)}.`,
        pass: VERDICT_PASS.fails,
        motion,
        missed: ["minLoadFactor"],
        notes,
      }
}
