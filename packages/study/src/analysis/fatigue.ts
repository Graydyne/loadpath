import {
  type Motion,
  cyclesText,
  formatFactor,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import { VERDICT_PASS, passingVerdict } from "../verdict"
import type { ModalVerdict } from "./modal"
import type { Life } from "../fatigue/evaluate"

/*
 * The fatigue study's verdict (docs/specs/study-types/09-fatigue.md §7): the life at the governing
 * spot against the cycles required, and the fatigue safety factor against its target. A life is
 * an estimate to two figures; the safety factor (how far every load could rise) is the number a
 * design change acts on.
 */

export interface FatigueVerdictInput {
  readonly life: Life
  readonly required: number | null
  /** Blocks in the duty when it is a spectrum (2 or more); 0 or 1 for constant amplitude. */
  readonly blocks: number
  readonly damage: number | null
  readonly safetyFactor: number | null
  /** The least safety factor that holds: the target, a company minimum, or 1. */
  readonly target: number
  /** Whether a target was set (by the study or the company), so the headline names it. */
  readonly targetSet: boolean
  readonly requiredBeyondData: boolean
  /** Where it governs, in place words: "the fillet under the boss". */
  readonly place: string
  /** The trusted peak's static safety factor at the largest block (yield / von Mises). */
  readonly firstCycleFactor: number | null
  /** How far the largest block moves the part. */
  readonly motion: Motion
}

/** "1 million cycles", "1 cycle". */
const cycles = (n: number) => `${cyclesText(n)} cycle${n === 1 ? "" : "s"}`

const lifeWords = (life: Life, place: string): string => {
  switch (life.kind) {
    case "life":
      return `lasts ${life.capped ? "at least" : "about"} ${cycles(life.cycles)} at ${place}`
    case "beyond":
      return `lasts more than ${cycles(life.cycles)} at ${place}, the end of the curve's range`
    case "endless":
      return "stays below the material's endurance limit everywhere, so no fatigue failure is predicted"
    case "short":
      return `lasts fewer than ${cycles(life.cycles)} at ${place}`
  }
}

/** The headline's life phrase, opening with a capital: "Lasts about 1.2 million cycles at …". */
const capital = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

export const LOW_CYCLE =
  "Stress-life fatigue covers lives of 1,000 cycles and more; shorter lives are low-cycle fatigue, which this study does not model."

export const fatigueVerdictOf = (v: FatigueVerdictInput): ModalVerdict => {
  const notes: string[] = []
  const { motion } = v
  if (v.firstCycleFactor !== null && v.firstCycleFactor < 1)
    return {
      outcome: "fails",
      headline: `Fails: it yields on the first cycle at ${v.place} (static safety factor ${formatFactor(v.firstCycleFactor)}), so stress-life does not apply.`,
      pass: VERDICT_PASS.fails,
      motion,
      missed: [],
      notes: [LOW_CYCLE],
    }
  const life = lifeWords(v.life, v.place)
  if (v.life.kind === "short") {
    const required = v.required
    return required !== null && required >= v.life.cycles
      ? {
          outcome: "fails",
          headline: `Fails: ${life}, against ${cycles(required)} required.`,
          pass: VERDICT_PASS.fails,
          motion,
          missed: ["minLife"],
          notes: [LOW_CYCLE],
        }
      : {
          outcome: "unchecked",
          headline: `${capital(life)}: below the range stress-life covers.`,
          pass: VERDICT_PASS.unchecked,
          motion,
          missed: [],
          notes: [LOW_CYCLE],
        }
  }
  if (v.required === null)
    return {
      outcome: "unchecked",
      headline: `${capital(life)}. Set the cycles it must last to judge it.`,
      pass: VERDICT_PASS.unchecked,
      motion,
      missed: [],
      notes,
      fix: { cmd: "study.set", minLife: "1e6" },
    }
  const spectrum = v.blocks > 1
  const duty = spectrum
    ? `the ${v.blocks}-block spectrum of ${cycles(v.required)}`
    : `${cycles(v.required)} required`
  if (v.requiredBeyondData || v.safetyFactor === null)
    return {
      outcome: "unchecked",
      headline: `${capital(life)}; Loadpath cannot judge ${duty}: it is past the end of the curve's range.`,
      pass: VERDICT_PASS.unchecked,
      motion,
      missed: [],
      notes,
    }
  const sf = v.safetyFactor
  const factor = `fatigue safety factor ${formatFactor(sf)}${v.targetSet ? ` (target ${formatNumber(v.target)})` : ""}`
  const damage =
    spectrum && v.damage !== null ? `, Miner's damage ${formatNumber(v.damage, 2)} of 1` : ""
  if (sf >= v.target)
    return {
      ...passingVerdict("holds", `Holds: ${life} (${duty})${damage}, ${factor}.`, motion),
      notes,
    }
  // Below the target: the cut in peak stress that would reach it (life goes with stress, not load).
  const cut = (1 - sf / v.target) * 100
  return {
    outcome: "fails",
    headline: `Fails: ${life} (${duty})${damage}, ${factor}. Cut the peak stress there by ${formatPercent(cut)} to reach it.`,
    pass: VERDICT_PASS.fails,
    motion,
    missed:
      v.life.kind === "life" && v.life.cycles < v.required ? ["minLife"] : ["targetSafetyFactor"],
    notes,
  }
}
