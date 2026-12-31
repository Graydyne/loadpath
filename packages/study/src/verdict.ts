import {
  type MaterialProperties,
  type GoverningPoint,
  type CriterionKey,
  type Motion,
  type PlasticLimit,
  type ResultSummary,
  type SuggestedFix,
  type VerdictOutcome,
  formatFactor,
  formatNumber,
  pastSmallMotion,
  plasticLimitWords,
} from "@loadpath/contracts"
import type { StaticCriteria } from "./model"
import { listWords } from "@loadpath/text"

/*
 * The verdict: which outcome the numbers give against the user's criteria, and the headline
 * that says it. One verb per outcome (VERDICT_WORD); the headline names every failing criterion,
 * worst first, so no failure hides in the numbers. Browser-safe: the server and the web app's
 * in-browser mock both call this, so they cannot disagree.
 */

export interface VerdictInput {
  /** The study's pass/fail criteria, as set (only the limit's value and text are read). */
  readonly criteria: {
    readonly targetSafetyFactor: StaticCriteria["targetSafetyFactor"]
    readonly maxDisplacement: { readonly value: number; readonly text: string } | null
    /** Bolted joints must not separate (assemblies spec 09); absent or null when not asked. */
    readonly noSeparation?: boolean | null
  }
  /**
   * Whether the preloaded joints stayed closed, for `noSeparation`: unknown when the model cannot
   * show it (bonded faces, no preloaded joint), with the reason. Absent: unknown.
   */
  readonly separation?: JointSeparation
  /** Trusted minimum safety factor; null when there is none (no yield strength, all singular). */
  readonly minSf: number | null
  /** Largest displacement, mm. */
  readonly displacement: number
  /** How far the part moves against what the analysis can follow. */
  readonly motion: Motion
  /** Trusted peak von Mises, MPa; null when every hot spot is singular. */
  readonly peakVonMises: number | null
  readonly material: Pick<MaterialProperties, "name" | "yield">
  /**
   * A run with plasticity (PRD H10): judged by its plastic strain, not by yield. A safety factor
   * below 1 then says only that the material yielded; the plastic strain says whether that is
   * acceptable. Absent on a linear-elastic run.
   */
  readonly plastic?: PlasticVerdictInput
}

/** What a plastic run's verdict reads: the governing plastic strain, its limit, the set left. */
export interface PlasticVerdictInput {
  /** The governing equivalent plastic strain (a fraction) and where; null: stays elastic. */
  readonly peak: { readonly value: number; readonly region: string } | null
  /** The limit and where it came from: the study's own, or the material's default. */
  readonly limit: PlasticLimit
  /** The largest displacement left after unloading, mm; null without an unload step. */
  readonly permanentSet: number | null
}

/**
 * The default limit and how it is chosen live with the result schema (contracts plastic-limit.ts):
 * the lower of 5% and half the material's cited elongation, else 5% taken from steel.
 */
export { DEFAULT_PLASTIC_STRAIN_LIMIT } from "@loadpath/contracts"

/** A strain fraction in words: 0.004 → "0.4%". */
export const strainText = (strain: number): string => `${formatNumber(strain * 100, 2)}%`

/** What the run says about its bolted joints separating (server preload.ts). */
export type JointSeparation =
  | { readonly state: "closed" }
  | { readonly state: "separated"; readonly where: string }
  | { readonly state: "unknown"; readonly why: string }

declare const followed: unique symbol
/** A motion the analysis can follow: only `passingVerdict` finds out, so only it can pass a part. */
type FollowedMotion = Motion & { readonly [followed]: true }
const isFollowed = (motion: Motion): motion is FollowedMotion => pastSmallMotion(motion) === null

/**
 * What a study type's numbers say. A pass needs a motion shown to be one the analysis can follow,
 * so a new study type cannot pass a part without saying how far it moves. A failure says which
 * criteria it missed (none: it fails whatever they are set to), so the design loop can judge it
 * again when one changes.
 */
export type Verdict = { readonly headline: string } & (
  | {
      readonly outcome: PassingOutcome
      readonly pass: true
      readonly motion: FollowedMotion
      readonly missed: readonly []
    }
  | {
      readonly outcome: Exclude<VerdictOutcome, PassingOutcome>
      readonly pass: false | null
      readonly motion: Motion
      readonly missed: readonly CriterionKey[]
    }
)

/** Why kept results are out of date when the study changed after them: the one wording. */
export const STALE_CHANGED = "The study changed since this run."
/** Why results are out of date when the company standards changed after them. */
export const STALE_STANDARDS = "The company standards changed since this run."
/** The same, while a new run of the changed study is going. */
export const STALE_RUNNING = "Running the changed study. This result is from the last run."

/** The verb that opens the headline, and what `pass` is, for each outcome. */
export const VERDICT_WORD: { readonly [K in VerdictOutcome]: string | null } = {
  holds: "Holds",
  belowStandard: "Holds, below company standard",
  fails: "Fails",
  yields: "Yields",
  yieldsLocally: "Yields locally",
  buckles: "Buckles",
  unchecked: null,
  refused: null,
}
export const VERDICT_PASS = {
  holds: true,
  belowStandard: false,
  fails: false,
  yields: false,
  yieldsLocally: true,
  buckles: false,
  unchecked: null,
  refused: null,
} as const satisfies { readonly [K in VerdictOutcome]: boolean | null }

/** The outcomes that pass a part. */
export type PassingOutcome = {
  [K in VerdictOutcome]: (typeof VERDICT_PASS)[K] extends true ? K : never
}[VerdictOutcome]

/**
 * The only way to pass a part: `outcome` when the analysis can follow its motion, else no verdict.
 * A failure is not asked: what fails at small motion is not saved by moving further.
 */
export const passingVerdict = (
  outcome: PassingOutcome,
  headline: string,
  motion: Motion,
): Verdict =>
  isFollowed(motion)
    ? { outcome, headline, pass: VERDICT_PASS[outcome], motion, missed: [] }
    : {
        outcome: "unchecked",
        headline: `No verdict: the part moves ${pastSmallMotion(motion) ?? "too much"} of its size, further than a linear analysis can follow.`,
        pass: VERDICT_PASS.unchecked,
        motion,
        missed: [],
      }

/** The verdict of a run with no trusted numbers, and so no motion to say. */
export const refusedVerdict = (
  headline: string,
  detail: string,
  notes: readonly string[] = [],
): ResultSummary["verdict"] => ({
  outcome: "refused",
  headline,
  detail,
  pass: VERDICT_PASS.refused,
  motion: null,
  missed: [],
  notes,
})

/** What a verdict is judged on. */
type CriterionId = "safetyFactor" | "displacement" | "separation" | "plasticStrain"

/** The study's setting behind each. */
const CRITERION_KEY = {
  safetyFactor: "targetSafetyFactor",
  displacement: "maxDisplacement",
  separation: "noSeparation",
  plasticStrain: "maxPlasticStrain",
} as const satisfies { readonly [K in CriterionId]: CriterionKey }

/** One criterion's state, for the card's title: what it is and whether it passed. */
export interface CriterionState {
  readonly id: CriterionId
  readonly state: "pass" | "fail" | "unknown"
}

interface Criterion extends CriterionState {
  /** How far past its limit (>1 fails): sorts failures worst first. */
  readonly severity: number
  /** "safety factor 1.36 against a target of 2" */
  readonly text: string
}

/** Why there is no safety factor, as the headline of an unchecked verdict. */
const noSafetyFactor = ({ material, peakVonMises }: VerdictInput): string =>
  material.yield === null
    ? `Peak stress ${peakVonMises === null ? "not reported" : `${formatNumber(peakVonMises)} MPa`}; no safety factor because ${material.name} has no yield strength.`
    : "No trusted peak stress: every hot spot is a singularity."

type CriteriaInput = Pick<
  VerdictInput,
  "criteria" | "minSf" | "displacement" | "separation" | "plastic"
>

/** "0.4% plastic strain at the fillet, below the 5% limit; springs back with 0.02 mm permanent set". */
const plasticCriterion = (p: PlasticVerdictInput): Criterion => {
  const limit = plasticLimitWords(p.limit)
  const set =
    p.permanentSet === null
      ? ""
      : `; springs back with ${formatNumber(p.permanentSet, 3)} mm permanent set`
  if (p.peak === null)
    return {
      id: "plasticStrain",
      state: "pass",
      severity: 0,
      text: `stays elastic: no plastic strain, within ${limit}`,
    }
  const fails = p.peak.value > p.limit.value
  return {
    id: "plasticStrain",
    state: fails ? "fail" : "pass",
    severity: p.peak.value / p.limit.value,
    text: `${strainText(p.peak.value)} plastic strain at ${p.peak.region}, ${fails ? "above" : "below"} ${limit}${fails ? "" : set}`,
  }
}

const criteriaOf = (input: CriteriaInput): Criterion[] => {
  const { minSf, displacement } = input
  const target = input.criteria.targetSafetyFactor
  const maxDisplacement = input.criteria.maxDisplacement
  // A plastic run's plastic strain comes first: it is what the verdict is about.
  const out: Criterion[] = input.plastic === undefined ? [] : [plasticCriterion(input.plastic)]
  if (target !== null) {
    out.push(
      minSf === null
        ? { id: "safetyFactor", state: "unknown", severity: 0, text: "safety factor" }
        : {
            id: "safetyFactor",
            state: minSf >= target ? "pass" : "fail",
            severity: target / minSf,
            text: `safety factor ${formatFactor(minSf)} against a target of ${formatNumber(target)}`,
          },
    )
  } else if (minSf !== null && minSf < 1 && input.plastic === undefined) {
    // No target, but stress above yield fails regardless; with plasticity, plastic strain judges.
    out.push({
      id: "safetyFactor",
      state: "fail",
      severity: 1 / minSf,
      text: `safety factor ${formatFactor(minSf)}, below 1`,
    })
  }
  if (maxDisplacement !== null) {
    const fails = displacement > maxDisplacement.value
    out.push({
      id: "displacement",
      state: fails ? "fail" : "pass",
      severity: displacement / maxDisplacement.value,
      text: `displacement ${formatNumber(displacement, 3)} mm ${fails ? "against" : "within"} a ${maxDisplacement.text} limit`,
    })
  }
  if (input.criteria.noSeparation === true) {
    // A joint the model cannot show separating is never said to stay closed (PRD §8).
    const s = input.separation ?? { state: "unknown", why: "the run did not judge its joints" }
    out.push(
      s.state === "separated"
        ? { id: "separation", state: "fail", severity: Infinity, text: s.where }
        : s.state === "closed"
          ? { id: "separation", state: "pass", severity: 0, text: "the bolted joints stay clamped" }
          : {
              id: "separation",
              state: "unknown",
              severity: 0,
              text: `joint separation, which is not judged: ${s.why}`,
            },
    )
  }
  return out
}

const sentence = (word: string, parts: readonly Criterion[]): string =>
  `${word}: ${parts.map((c) => c.text).join(", and ")}.`

export const verdictOf = (input: VerdictInput): Verdict => {
  const all = criteriaOf(input)
  const failing = all.filter((c) => c.state === "fail").toSorted((a, b) => b.severity - a.severity)
  const passing = all.filter((c) => c.state === "pass")
  const unknown = all.some((c) => c.state === "unknown")
  const yielded = input.plastic !== undefined && input.plastic.peak !== null
  const { motion } = input
  const failed =
    input.minSf !== null && input.minSf < 1 && input.plastic === undefined
      ? "yields"
      : failing.length > 0
        ? "fails"
        : null
  if (failed !== null)
    return {
      outcome: failed,
      headline: sentence(VERDICT_WORD[failed] ?? "", failing),
      pass: VERDICT_PASS[failed],
      motion,
      missed: failing.map((c) => CRITERION_KEY[c.id]),
    }
  if (!unknown && passing.length > 0) {
    const outcome = yielded ? "yieldsLocally" : "holds"
    return passingVerdict(outcome, sentence(VERDICT_WORD[outcome] ?? "", passing), motion)
  }
  const known = passing.length === 0 ? "" : ` ${capitalised(sentence("", passing).slice(2))}`
  const separation = all.find((c) => c.id === "separation" && c.state === "unknown")
  const headline =
    separation !== undefined
      ? `No verdict: ${separation.text}.${known}`
      : input.minSf === null
        ? `${noSafetyFactor(input)}${known}`
        : `No pass/fail criteria set: minimum safety factor ${formatFactor(input.minSf)}.`
  return { outcome: "unchecked", headline, pass: VERDICT_PASS.unchecked, motion, missed: [] }
}

/** Every criterion that applies, failures first and worst first, then the rest in order. */
export const verdictCriteria = (input: CriteriaInput): readonly CriterionState[] => {
  const all = criteriaOf(input)
  const failing = all.filter((c) => c.state === "fail").toSorted((a, b) => b.severity - a.severity)
  return [...failing, ...all.filter((c) => c.state !== "fail")].map(({ id, state }) => ({
    id,
    state,
  }))
}

const CRITERION_NAME: { readonly [K in CriterionId]: string } = {
  safetyFactor: "safety factor",
  displacement: "displacement",
  separation: "joint separation",
  plasticStrain: "plastic strain",
}

/**
 * The card's title: the verb and the criteria it failed on, worst first, in one short line with
 * no numbers and no colon ("Fails on displacement and safety factor"). The numbers follow it in a
 * paragraph; the full sentence (`verdictOf().headline`) stays for agents and the report.
 */
export const verdictTitle = (
  outcome: VerdictOutcome,
  criteria: readonly CriterionState[],
  motion: Motion | null,
): string => {
  const names = (state: CriterionState["state"]) =>
    criteria.filter((c) => c.state === state).map((c) => CRITERION_NAME[c.id])
  switch (outcome) {
    case "fails":
      return `Fails on ${listWords(names("fail"))}`
    case "yields":
      return "Yields under this load"
    case "yieldsLocally":
      return "Yields locally, within its limit"
    case "buckles":
      return "Buckles under this load"
    case "holds":
      return "Holds"
    case "belowStandard":
      return "Holds, below company standard"
    case "unchecked":
      return criteria.some((c) => c.id === "separation" && c.state === "unknown")
        ? "Joint separation not judged"
        : criteria.some((c) => c.state === "unknown")
          ? "No safety factor"
          : pastSmallMotion(motion) !== null
            ? "Moves too far to judge"
            : "No pass/fail criteria set"
    case "refused":
      return "No result"
  }
}

const capitalised = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** A headline split so its verb can be styled: `word + rest` is the headline; `failed` colours it. */
export interface HeadlineParts {
  readonly word: string | null
  readonly rest: string
  readonly failed: boolean
}

export const splitHeadline = (outcome: VerdictOutcome, headline: string): HeadlineParts => {
  const word = VERDICT_WORD[outcome]
  const failed = VERDICT_PASS[outcome] === false
  return word !== null && headline.startsWith(word)
    ? { word, rest: headline.slice(word.length), failed }
    : { word: null, rest: headline, failed }
}

type QualityBadge = ResultSummary["quality"]["badge"]
type CheckStatus = ResultSummary["quality"]["checks"][number]["status"]

/** The quality badge for a run's checks: red if any failed, amber if any warned, else green. */
export const badgeOf = (checks: readonly { readonly status: CheckStatus }[]): QualityBadge =>
  checks.some((c) => c.status === "fail")
    ? "red"
    : checks.some((c) => c.status === "warn")
      ? "amber"
      : "green"

/** The headline when a run would pass but failed a quality check. */
export const UNTRUSTED_HEADLINE = "No verdict: this result can't be trusted yet."
/** Said with a failure whose run failed a quality check: the failure stands. */
export const UNTRUSTED_NOTE =
  "This result isn't trusted, so the real number could be better or worse. Treat the part as failing until it is."

type Quality = ResultSummary["quality"]
type Check = Quality["checks"][number]
type SummaryVerdict = ResultSummary["verdict"]

/** Failures that undo every number of a run, gravest first; any other comes after, in order. */
const GRAVEST: readonly Check["id"][] = [
  "equilibrium",
  "bodyBalance",
  "heatBalance",
  "rigidBody",
  "mesh",
  "solver",
]

const gravestFailure = (checks: readonly Check[]): Check | undefined => {
  const failed = checks.filter((c) => c.status === "fail")
  const first = GRAVEST.find((id) => failed.some((c) => c.id === id))
  return failed.find((c) => c.id === first) ?? failed[0]
}

/**
 * A verdict beside the quality it was reached with: a red one never says a part passes. Whatever
 * would have passed becomes no verdict, and a failure stands, with a note.
 */
export const trustedVerdict = (verdict: SummaryVerdict, quality: Quality): SummaryVerdict => {
  if (quality.badge !== "red") return verdict
  // "Holds, below company standard" does not pass, but opens like something that does.
  if (VERDICT_PASS[verdict.outcome] === true || verdict.outcome === "belowStandard")
    return {
      ...verdict,
      outcome: "unchecked",
      pass: VERDICT_PASS.unchecked,
      headline: UNTRUSTED_HEADLINE,
      detail: gravestFailure(quality.checks)?.message ?? verdict.detail,
      missed: [],
    }
  return VERDICT_PASS[verdict.outcome] === false && !verdict.notes.includes(UNTRUSTED_NOTE)
    ? { ...verdict, notes: [UNTRUSTED_NOTE, ...verdict.notes] }
    : verdict
}

/**
 * How every run ends: its verdict and its checks become the summary's together, so a study type
 * cannot report one without the other having its say. The badge is given out nowhere else.
 */
export const concluded = (
  verdict: SummaryVerdict,
  checks: readonly Check[],
): {
  readonly verdict: SummaryVerdict
  readonly quality: Quality
  readonly badge: QualityBadge
} => {
  const badge = badgeOf(checks)
  const quality: Quality = { badge, checks }
  return { verdict: trustedVerdict(verdict, quality), quality, badge }
}

/** Where the part is weakest, as a solved verdict's one-sentence detail. */
export const verdictDetail = (input: {
  /** The trusted peak von Mises, MPa, at the governing point; null when every hot spot is singular. */
  readonly weakest: { readonly vonMises: number; readonly point: GoverningPoint } | null
  readonly displacement: number
  readonly displacementRegion: string
  readonly material: Pick<MaterialProperties, "yield">
}): string =>
  input.weakest === null
    ? `Largest displacement ${formatNumber(input.displacement, 3)} mm at ${input.displacementRegion}.`
    : `Weakest at ${input.weakest.point.region}: von Mises ${formatNumber(input.weakest.vonMises)} MPa${input.material.yield === null ? "" : ` against a yield strength of ${formatNumber(input.material.yield)} MPa`}.`

/** What qualifies a solved verdict and is said nowhere else, and the command that acts on it. */
export const verdictNotes = (input: {
  readonly criteria: StaticCriteria
  readonly material: Pick<MaterialProperties, "name" | "printed">
  /** A run with plasticity is always judged, by its plastic strain limit: no target to ask for. */
  readonly plastic?: boolean
}): { readonly notes: readonly string[]; readonly fix?: SuggestedFix } => {
  const notes: string[] = []
  if (input.material.printed)
    notes.push(
      `${input.material.name} is printed: it is weaker across its layers (often half as strong) than these properties assume, so this result is optimistic. Orient the print so loads run along the layers, or use a larger safety target.`,
    )
  const { targetSafetyFactor, maxDisplacement } = input.criteria
  if (targetSafetyFactor !== null || maxDisplacement !== null || input.plastic === true)
    return { notes }
  // The headline already says no criteria are set; the note only says what to do about it.
  notes.push("Set a target safety factor to get a pass or fail.")
  return { notes, fix: { cmd: "study.set", targetSafetyFactor: 2 } }
}

/** A run refused because its solution failed the equilibrium or mesh check. */
export const QUALITY_REFUSAL = {
  headline: "No result: the solution failed its quality checks.",
  detail: "Numbers are withheld rather than shown wrong.",
  notes: ["Try a different mesh size and run again; if it repeats, report it with the study file."],
} as const

/** A run refused because nothing stops the part moving; the solver's message is the detail. */
export const NOT_HELD_HEADLINE = "No result: the part is not held."
