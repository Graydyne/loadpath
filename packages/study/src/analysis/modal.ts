import { type CriteriaOf, NO_MOTION, type SuggestedFix, formatNumber } from "@loadpath/contracts"
import type { Verdict } from "../verdict"
import { VERDICT_PASS, passingVerdict } from "../verdict"

/*
 * The frequency study's verdict (docs/specs/study-types/02 §7), judged on the elastic modes only:
 * the first mode against `minFrequency`, every mode against the `avoid` bands. Without a criterion
 * the verdict is unchecked: a natural frequency is neither good nor bad until something shakes
 * the part, so there is no safety factor here, and no load moves it.
 */

export interface ModalVerdictInput {
  readonly criteria: Pick<CriteriaOf<"modal">, "minFrequency" | "avoid">
  /** The elastic modes, lowest first: at least one. */
  readonly modes: readonly [{ readonly frequency: number }, ...{ readonly frequency: number }[]]
}

export type ModalVerdict = Verdict & {
  readonly notes: readonly string[]
  readonly fix?: SuggestedFix
}

interface Failure {
  /** How far past the limit: sorts failures worst first (>1). */
  readonly severity: number
  readonly text: string
  readonly criterion: "minFrequency" | "avoid"
}

const hz = (f: number) => `${formatNumber(f)} Hz`

const bandText = (b: CriteriaOf<"modal">["avoid"][number]) =>
  `the band from ${b.from.text} to ${b.to.text}`

/** The first mode in words, as every headline opens. */
const firstMode = (f: number) => `the first mode, ${hz(f)},`

export const modalVerdictOf = ({ criteria, modes }: ModalVerdictInput): ModalVerdict => {
  const f1 = modes[0].frequency
  const failures: Failure[] = []
  const passes: string[] = []
  const min = criteria.minFrequency
  if (min !== null) {
    if (f1 < min.value)
      failures.push({
        criterion: "minFrequency",
        severity: min.value / f1,
        text: `${firstMode(f1)} is below the ${min.text} minimum`,
      })
    else passes.push(`${firstMode(f1)} is above the ${min.text} minimum`)
  }
  for (const band of criteria.avoid) {
    const inside = modes
      .map((m, i) => ({ n: i + 1, f: m.frequency }))
      .filter((m) => m.f >= band.from.value && m.f <= band.to.value)
    const half = (band.to.value - band.from.value) / 2
    for (const m of inside) {
      // 1 at the band's edge, 2 at its middle.
      const depth = Math.min(m.f - band.from.value, band.to.value - m.f) / half
      failures.push({
        criterion: "avoid",
        severity: 1 + depth,
        text: `mode ${m.n}, ${hz(m.f)}, is inside ${bandText(band)}`,
      })
    }
    if (inside.length === 0) passes.push(`no mode is inside ${bandText(band)}`)
  }
  if (failures.length > 0) {
    const worst = failures.toSorted((a, b) => b.severity - a.severity)
    return {
      outcome: "fails",
      headline: `Fails: ${worst.map((f) => f.text).join(", and ")}.`,
      pass: VERDICT_PASS.fails,
      motion: NO_MOTION,
      missed: worst.map((f) => f.criterion),
      notes: [],
    }
  }
  if (passes.length > 0)
    return {
      ...passingVerdict("holds", `Holds: ${passes.join(", and ")}.`, NO_MOTION),
      notes: [],
    }
  return {
    outcome: "unchecked",
    headline: `The first mode is ${hz(f1)}. Set a minimum frequency or a band to avoid to judge it.`,
    pass: VERDICT_PASS.unchecked,
    motion: NO_MOTION,
    missed: [],
    notes: [],
    fix: { cmd: "study.set", minFrequency: `${formatNumber(f1 / 2)} Hz` },
  }
}

/** Two modes this close (relative) are one repeated root, e.g. a square section's two bendings. */
const PAIR_TOLERANCE = 0.005

/**
 * For each mode, the number of the mode it pairs with (within PAIR_TOLERANCE), else null. Modes
 * are numbered from 1, lowest first.
 */
export const modePairs = (frequencies: readonly number[]): readonly (number | null)[] =>
  frequencies.map((f, i) => {
    const near = (j: number) => {
      const g = frequencies[j]
      return g !== undefined && Math.abs(g - f) <= PAIR_TOLERANCE * Math.max(f, g)
    }
    if (near(i - 1)) return i
    if (near(i + 1)) return i + 2
    return null
  })
