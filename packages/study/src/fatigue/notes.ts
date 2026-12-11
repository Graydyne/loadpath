import { STRESS_MEASURE_WORDS, type StressMeasure, cyclesText } from "@loadpath/contracts"
import { type CurveUse, HANDBOOK_RANGE } from "./curve"
import type { Life } from "./evaluate"
import type { FatigueMaterial } from "./material"

/*
 * What every fatigue result says about how it was made, once each: the curve and its source, the
 * stress measure, how mean stress and Marin's factors were applied, the loading model, and what
 * is not modelled. The report lists the same sentences as its assumptions.
 */

export interface FatigueNotesInput {
  readonly material: FatigueMaterial
  readonly curve: CurveUse
  readonly measure: StressMeasure
  /** marinWords: every factor and its source. */
  readonly marin: string
  readonly blocks: number
  readonly life: Life
}

export const NOT_MODELLED =
  "Not modelled: welded joints (not assessed; they need weld-detail curves), notch sensitivity (the computed peak stress is used in full, which is cautious at sharp notches), corrosion, temperature and residual stress."

export const ESTIMATE =
  "A fatigue life is an estimate from specimen data with wide scatter; test the part before relying on it for safety."

export const fatigueNotes = (n: FatigueNotesInput): readonly string[] => {
  const handbook = n.curve.range.to === HANDBOOK_RANGE.to && n.curve.test === "axial"
  return [
    `S-N curve for ${n.material.name}: ${n.material.data.conditions} Source: ${n.material.source}.`,
    `Stress measure: the ${STRESS_MEASURE_WORDS[n.measure]}, read at trusted surface nodes outside the static run's excluded singular regions.`,
    n.curve.meanStressWords,
    n.marin,
    n.blocks > 1
      ? "Load spectrum by Miner's rule: damage adds linearly whatever the order of the blocks, which can be unconservative when the high loads come first."
      : "Constant-amplitude cycles of the study's loads, scaled between peak and valley; loads that change direction need load cases, which this build does not have.",
    ...(handbook
      ? [
          `Loadpath reads this handbook fit only between ${cyclesText(HANDBOOK_RANGE.from)} and ${cyclesText(HANDBOOK_RANGE.to)} cycles.`,
        ]
      : []),
    ...(n.life.kind === "beyond" || (n.life.kind === "life" && n.life.capped)
      ? [
          "Where a cycle falls past the end of the curve's data, its life is capped there, never read off an extended curve.",
        ]
      : []),
    NOT_MODELLED,
    ESTIMATE,
  ]
}
