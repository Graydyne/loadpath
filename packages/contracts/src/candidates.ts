import { Effect, Schema } from "effect"
import type { GoalLimits } from "./analysis"

import { KeptVerdictSchema, type Why, whyVerdict } from "./criterion-ranking"
import { formatFactor, formatNumber, massText } from "./format"
import { Vec3Schema } from "./geometry"
import { KeptMotionSchema, pastSmallMotion } from "./motion"
import {
  type Goal,
  GoalSchema,
  type Objective,
  OBJECTIVE_BEST,
  OBJECTIVE_TEXT,
  goalText,
  minimises,
  objectiveOf,
} from "./goal"
import type { QualityCheckId } from "./results"

/*
 * The design loop's candidates: each version of the part that was run while the study had a goal,
 * measured once (CandidateRecord) and judged against the goal and the study's criteria whenever it
 * is read (judgeCandidates), so changing the goal or a target re-ranks without running again.
 * Only a trusted run that meets every constraint is eligible, and "best" is the best eligible one:
 * a run that looks better because its peak sits at a sharp corner, or because its mesh had not
 * converged, is listed with that reason and never wins. So is one whose verdict fails, one that
 * moves further than its analysis can follow, and one recorded before Loadpath kept either.
 */

const Trust = Schema.Literals(["green", "amber", "red"])

/** One run of one version of the part, as measured when it finished. */
export const CandidateRecordSchema = Schema.Struct({
  /** Its number in the study's list: "candidate 6". Never reused. */
  n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  /** The part's file name and its contents' sha256: which version of the CAD this was. */
  file: Schema.String,
  sha256: Schema.String,
  finishedAt: Schema.String,
  /** The quality badge: green trusted, amber trusted with caveats, red not trusted. */
  trust: Trust,
  /** Why its numbers are not trusted, one phrase per failed check; empty unless `trust` is red. */
  untrusted: Schema.Array(Schema.String),
  /** Every stress peak sat at a sharp corner or a support's edge, so it has no trusted peak. */
  singularPeak: Schema.Boolean,
  massKg: Schema.NullOr(Schema.Finite),
  /** Lowest trusted safety factor. */
  safetyFactor: Schema.NullOr(Schema.Finite),
  /** Trusted peak von Mises, MPa. */
  peakStress: Schema.NullOr(Schema.Finite),
  /** Peak displacement magnitude, mm. */
  displacement: Schema.NullOr(Schema.Finite),
  /** The displacement at the goal's probe point, mm; null value when the point is off the part. */
  probe: Schema.NullOr(Schema.Struct({ at: Vec3Schema, value: Schema.NullOr(Schema.Finite) })),
  /** The first elastic natural frequency, Hz. */
  frequency: Schema.NullOr(Schema.Finite),
  /** The first positive buckling load factor. */
  loadFactor: Schema.NullOr(Schema.Finite),
  /** How far it moves, as its verdict judged it; null when the run was refused. */
  motion: KeptMotionSchema,
  /** What the run's verdict said; null in records kept before the design loop read it. */
  verdict: Schema.NullOr(KeptVerdictSchema).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
}).annotate({ identifier: "CandidateRecord" })
export type CandidateRecord = typeof CandidateRecordSchema.Type

const CONSTRAINED = ["safetyFactor", "displacement", "frequency", "loadFactor"] as const
type Constrained = (typeof CONSTRAINED)[number]

/** One constraint as a candidate met it or not. */
export const ConstraintCheckSchema = Schema.Struct({
  quantity: Schema.Literals(CONSTRAINED),
  value: Schema.NullOr(Schema.Finite),
  limit: Schema.Finite,
  /** False for the floor every verdict keeps unasked: a safety or load factor of 1. */
  set: Schema.Boolean,
  met: Schema.Boolean,
  /** "safety factor 2.04 (target ≥ 2)" */
  text: Schema.String,
})
export type ConstraintCheck = typeof ConstraintCheckSchema.Type

/** A candidate judged against the goal and the study's criteria as they are now. */
export const CandidateSchema = Schema.Struct({
  n: Schema.Int,
  file: Schema.String,
  sha256: Schema.String,
  finishedAt: Schema.String,
  trust: Trust,
  /** The goal's quantity, in its internal unit (kg, MPa, mm, Hz, or a factor); null unmeasured. */
  objective: Schema.NullOr(Schema.Finite),
  /** The same in words with its unit: "212 g", "118 MPa", "0.412 mm", "2.04", "312 Hz". */
  value: Schema.NullOr(Schema.String),
  constraints: Schema.Array(ConstraintCheckSchema),
  eligible: Schema.Boolean,
  /** Why it cannot be best, as a phrase after "it": "isn't trusted: its peak sits at a sharp corner". */
  reason: Schema.NullOr(Schema.String),
  /** The same in a few words for a table cell: "peak at a sharp corner", "below target". */
  brief: Schema.NullOr(Schema.String),
}).annotate({ identifier: "Candidate" })
export type Candidate = typeof CandidateSchema.Type

/** The goal, every candidate judged, and the best eligible one's number. */
export const DesignStateSchema = Schema.Struct({
  goal: GoalSchema,
  /** "Minimise mass, keeping the safety factor at least 2." */
  text: Schema.String,
  /** The same as a list heading: "Lightest that holds at safety factor 2". */
  title: Schema.String,
  candidates: Schema.Array(CandidateSchema),
  best: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "DesignState" })
export type DesignState = typeof DesignStateSchema.Type

/** Where a run stands in the design loop: the line replies print, its candidate and the best. */
export const DesignStandingSchema = Schema.Struct({
  /** "Candidate 6: 212 g, safety factor 2.04 (target ≥ 2). New best, 9% lighter than candidate 4." */
  line: Schema.String,
  /**
   * The line's case: the first eligible candidate, a new version that beats the best, behind the
   * best, better but unable to count, unable to count, or a version already listed run again
   * (never a new best). The app says it in a few words from this.
   */
  kind: Schema.Literals(["first", "newBest", "behind", "wouldWin", "ineligible", "again"]),
  candidate: CandidateSchema,
  best: Schema.NullOr(CandidateSchema),
  /** How much a new best improves on the best before it: "4 g lighter than candidate 4". */
  gain: Schema.NullOr(Schema.String),
}).annotate({ identifier: "DesignStanding" })
export type DesignStanding = typeof DesignStandingSchema.Type

// ---------------------------------------------------------------------------------------------
// Measuring

/**
 * Why a failed check leaves a run untrusted, as a phrase after "isn't trusted:". Keyed by every
 * check id, so a new check does not compile until it says what its failure means here.
 */
export const UNTRUSTED_BECAUSE: { readonly [K in QualityCheckId]: string } = {
  equilibrium: "its reactions don't balance its loads",
  mesh: "its mesh has inverted elements",
  singularity: "its peak sits at a sharp corner",
  convergence: "its peak still changed with a finer mesh, so the mesh hadn't converged",
  rigidBody: "the part was free to move",
  solver: "the solver reported a problem",
  heatBalance: "its heat doesn't balance",
  modesFound: "fewer modes were found than asked for",
  rigidModes: "its free motions could not be counted",
  modeShape: "its modes are local, not of the whole part",
  massParticipation: "its modes leave out too much of its mass",
  timeStep: "its time step was too coarse",
  notch: "its notch could not be allowed for",
  idealisation: "its shells or beams don't suit its shape",
  ties: "its bonded faces didn't all connect",
  bodyBalance: "a body's forces don't balance",
  contact: "its contact didn't settle",
  connectors: "a connector didn't carry its load",
  preload: "a bolt did not reach or keep its preload",
  meshIndependence: "its numbers changed between meshes",
  standard: "it doesn't meet the company standards' checks",
  increments: "its load could not all be applied",
  incrementSize: "its answer changed when the load steps were halved",
  curveRange: "its plastic strain ran past the material's stress-strain data",
  rotation: "it turned too far for a small-deflection answer",
}

// ---------------------------------------------------------------------------------------------
// Judging

/** A value of a quantity in words with its unit. */
const QUANTITY_WORDS: { readonly [K in Objective]: (v: number) => string } = {
  mass: massText,
  peakStress: (v) => `${formatNumber(v)} MPa`,
  displacement: (v) => `${formatNumber(v, 3)} mm`,
  safetyFactor: formatFactor,
  frequency: (v) => `${formatNumber(v)} Hz`,
  loadFactor: formatFactor,
}

/** The goal's quantity as `record` measured it; null when it was not. */
const objectiveValue = (record: CandidateRecord, goal: Goal): number | null => {
  if ("minimise" in goal && goal.minimise === "displacement" && goal.at !== undefined) {
    const at = goal.at
    const probe = record.probe
    return probe !== null && probe.at.every((v, i) => v === at[i]) ? probe.value : null
  }
  return record[RECORDED[objectiveOf(goal)]]
}

/** Where a record keeps each quantity. */
const RECORDED = {
  mass: "massKg",
  peakStress: "peakStress",
  displacement: "displacement",
  safetyFactor: "safetyFactor",
  frequency: "frequency",
  loadFactor: "loadFactor",
} as const satisfies { readonly [K in Objective]: keyof CandidateRecord }

const CONSTRAINT_NAME: { readonly [K in Constrained]: string } = {
  safetyFactor: "safety factor",
  displacement: "displacement",
  frequency: "first frequency",
  loadFactor: "load factor",
}

/** What a failed constraint is called after "it": "misses the safety factor target". */
const MISSED: { readonly [K in Constrained]: (set: boolean) => string } = {
  safetyFactor: (set) => (set ? "misses the safety factor target" : "yields"),
  displacement: () => "exceeds the displacement limit",
  frequency: () => "misses the minimum frequency",
  loadFactor: (set) => (set ? "misses the minimum load factor" : "buckles"),
}

const constraintOf = (
  quantity: Constrained,
  value: number | null,
  bound: { readonly limit: number; readonly set: boolean; readonly text: string },
  atMost: boolean,
): ConstraintCheck => {
  const met = value !== null && (atMost ? value <= bound.limit : value >= bound.limit)
  const shown = value === null ? "unknown" : QUANTITY_WORDS[quantity](value)
  const limit = bound.set
    ? ` (${quantity === "safetyFactor" ? "target" : atMost ? "limit" : "minimum"} ${atMost ? "≤" : "≥"} ${bound.text})`
    : ` (below ${bound.text})`
  return {
    quantity,
    value,
    limit: bound.limit,
    set: bound.set,
    met,
    text: `${CONSTRAINT_NAME[quantity]} ${shown}${bound.set || !met ? limit : ""}`,
  }
}

/** Each constraint the limits set, as `record` met it. A floor nobody set shows only when missed. */
const constraintsOf = (record: CandidateRecord, limits: GoalLimits): ConstraintCheck[] => {
  const out: ConstraintCheck[] = []
  const factor = (q: "safetyFactor" | "loadFactor") => {
    const f = limits[q]
    if (f !== null)
      out.push(constraintOf(q, record[q], { ...f, text: formatNumber(f.limit) }, false))
  }
  // A run with plasticity is judged by its plastic strain: below 1 says only that it yielded.
  const plastic = (record.verdict?.readings.maxPlasticStrain ?? null) !== null
  if (!plastic || limits.safetyFactor?.set === true) factor("safetyFactor")
  if (limits.displacement !== null)
    out.push(
      constraintOf(
        "displacement",
        record.displacement,
        { ...limits.displacement, set: true },
        true,
      ),
    )
  if (limits.frequency !== null)
    out.push(constraintOf("frequency", record.frequency, { ...limits.frequency, set: true }, false))
  factor("loadFactor")
  return out
}

/** A missed constraint in a few words, for a table cell. */
const MISSED_BRIEF: { readonly [K in Constrained]: (set: boolean) => string } = {
  safetyFactor: (set) => (set ? "below target" : "yields"),
  displacement: () => "over the displacement limit",
  frequency: () => "below the minimum frequency",
  loadFactor: (set) => (set ? "below target" : "buckles"),
}

/**
 * Why a candidate that meets every constraint still cannot count: its verdict fails, it moves too
 * far for its numbers to mean anything, or its record is from before either was kept. Such a
 * record may hide a failure, so it counts once that version is run again.
 */
const whyRun = (record: CandidateRecord, limits: GoalLimits): Why | null => {
  if (record.verdict === null)
    return {
      reason:
        "was run before Loadpath kept each version's verdict; run this version again to count it",
      brief: "needs a re-run",
    }
  const why = whyVerdict(record.verdict, limits.criteria)
  if (why !== null) return why
  const tooFar = pastSmallMotion(record.motion)
  return tooFar === null
    ? null
    : {
        reason: `moves too far to judge: ${tooFar} of its size, further than a linear analysis can follow`,
        brief: "moves too far to judge",
      }
}

/** Why `record` cannot be best, untrusted first; null when it can. */
const whyNot = (
  record: CandidateRecord,
  objective: number | null,
  goal: Goal,
  constraints: readonly ConstraintCheck[],
  limits: GoalLimits,
): Why | null => {
  if (record.trust === "red")
    return { reason: `isn't trusted: ${record.untrusted.join("; ")}`, brief: "not trusted" }
  const unknown = objective === null || constraints.some((c) => c.value === null)
  if (unknown && record.singularPeak)
    return {
      reason: `isn't trusted: ${UNTRUSTED_BECAUSE.singularity}, so it has no trusted peak stress`,
      brief: "peak at a sharp corner",
    }
  if (objective === null) {
    const quantity = OBJECTIVE_TEXT[objectiveOf(goal)]
    return "at" in goal && goal.at !== undefined
      ? {
          reason:
            "has no displacement at the goal's point: the point is not on this version of the part",
          brief: "point not on the part",
        }
      : { reason: `has no ${quantity} to compare`, brief: `no ${quantity}` }
  }
  const missed = constraints.find((c) => !c.met)
  if (missed === undefined) return whyRun(record, limits)
  const name = CONSTRAINT_NAME[missed.quantity]
  return missed.value === null
    ? { reason: `has no ${name} to judge`, brief: `no ${name}` }
    : {
        reason: `${MISSED[missed.quantity](missed.set)}: ${missed.text}`,
        brief: MISSED_BRIEF[missed.quantity](missed.set),
      }
}

/** True when `a` is a better value of the goal's quantity than `b`. */
export const betterThan = (goal: Goal, a: number, b: number): boolean =>
  minimises(goal) ? a < b : a > b

/** The best eligible candidate: the best objective, the earlier on a tie; null when none. */
export const bestOf = (goal: Goal, candidates: readonly Candidate[]): Candidate | null =>
  candidates.reduce<Candidate | null>((best, c) => {
    if (!c.eligible || c.objective === null) return best
    return best === null || best.objective === null || betterThan(goal, c.objective, best.objective)
      ? c
      : best
  }, null)

/** One record judged against `goal` and the study's constraints now. */
export const judgeCandidate = (
  record: CandidateRecord,
  goal: Goal,
  limits: GoalLimits,
): Candidate => {
  const objective = objectiveValue(record, goal)
  const constraints = constraintsOf(record, limits)
  const why = whyNot(record, objective, goal, constraints, limits)
  return {
    n: record.n,
    file: record.file,
    sha256: record.sha256,
    finishedAt: record.finishedAt,
    trust: record.trust,
    objective,
    value: objective === null ? null : QUANTITY_WORDS[objectiveOf(goal)](objective),
    constraints,
    eligible: why === null,
    reason: why?.reason ?? null,
    brief: why?.brief ?? null,
  }
}

/** "Minimise mass, keeping the safety factor at least 2 and displacement at most 0.5 mm." */
export const goalSentence = (goal: Goal, limits: GoalLimits): string => {
  const keep = [
    limits.safetyFactor?.set === true
      ? `the safety factor at least ${formatNumber(limits.safetyFactor.limit)}`
      : null,
    limits.displacement === null ? null : `displacement at most ${limits.displacement.text}`,
    limits.frequency === null ? null : `the first frequency at least ${limits.frequency.text}`,
    limits.loadFactor?.set === true
      ? `the load factor at least ${formatNumber(limits.loadFactor.limit)}`
      : null,
  ].filter((k) => k !== null)
  const what = goalText(goal)
  const head = `${what.charAt(0).toUpperCase()}${what.slice(1)}`
  return keep.length === 0
    ? `${head}; the study sets no targets to keep.`
    : `${head}, keeping ${keep.join(" and ")}.`
}

/**
 * "Lightest that holds at safety factor 2", "Stiffest that holds, within 0.5 mm", "Highest first
 * frequency": the best by the goal, and what it must keep, as few words as a heading takes.
 */
export const goalTitle = (goal: Goal, limits: GoalLimits): string => {
  const keep = [
    limits.safetyFactor?.set === true
      ? `safety factor ${formatNumber(limits.safetyFactor.limit)}`
      : null,
    limits.loadFactor?.set === true ? `load factor ${formatNumber(limits.loadFactor.limit)}` : null,
  ].filter((k) => k !== null)
  const within = [
    limits.displacement === null ? null : `within ${limits.displacement.text}`,
    limits.frequency === null ? null : `above ${limits.frequency.text}`,
  ].filter((k) => k !== null)
  // A stress or buckling study holds or fails even with no target: a floor of 1.
  const holds = limits.safetyFactor !== null || limits.loadFactor !== null
  const head = OBJECTIVE_BEST[objectiveOf(goal)]
  const held = holds ? ` that holds${keep.length === 0 ? "" : ` at ${keep.join(" and ")}`}` : ""
  return [`${head}${held}`, ...within].join(", ")
}

/** Every record judged, and the best eligible one. */
export const judgeCandidates = (
  records: readonly CandidateRecord[],
  goal: Goal,
  limits: GoalLimits,
): DesignState => {
  const candidates = records.map((r) => judgeCandidate(r, goal, limits))
  return {
    goal,
    text: goalSentence(goal, limits),
    title: goalTitle(goal, limits),
    candidates,
    best: bestOf(goal, candidates)?.n ?? null,
  }
}
