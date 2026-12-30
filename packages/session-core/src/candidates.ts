import {
  type Author,
  type CandidateRecord,
  type CriterionReadings,
  type KeptVerdict,
  NO_READINGS,
  type StaticResults,
  CandidateRecordSchema,
  type DesignState,
  type Goal,
  type GoalLimits,
  type ResultSummary,
  type SummaryOf,
  type SummaryTable,
  UNTRUSTED_BECAUSE,
  decodeOrError,
  goalLimitsOf,
  judgeCandidates,
  matchSummary,
  standingOf,
  staticResultsOf,
} from "@loadpath/contracts"
import { type Study, partMassKg, withStandardTargets } from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { type Candidates, NO_CANDIDATES } from "./candidate-list.ts"
import { resultsDirOf } from "./kept-results.ts"
import { resolveWrite } from "./paths.ts"
import type { Solved } from "./services.ts"
import { type Core, type RunResults, fileOf } from "./state.ts"
import { writeAtomically } from "./write.ts"

/*
 * The design loop's candidates (contracts candidates.ts): while the study has a goal, each run of
 * a new version of the part is measured once and kept, keyed by the part's sha256 (a version run
 * again replaces its own record, keeping its number). They are judged against the goal and the
 * study's criteria only when read, so a new goal or target re-ranks them without a run.
 *
 * The list is kept beside the study in `<study>.loadpath.results/candidates.json`, never in the
 * study or its history, so a re-import, a reopen or a run on another version never loses it.
 */

/** How many candidates a study keeps: a long design session, not an unbounded file. */
const CANDIDATE_LIMIT = 200

const FORMAT = "loadpath.candidates"
const FILE = "candidates.json"

const CandidatesFileSchema = Schema.Struct({
  format: Schema.Literal(FORMAT),
  version: Schema.Literal(1),
  next: Schema.Int,
  lastBest: Schema.NullOr(Schema.Int),
  /** Absent in files from before it was kept: read as a new version. */
  lastAgain: Schema.optionalKey(Schema.Boolean),
  records: Schema.Array(CandidateRecordSchema),
})

// ---------------------------------------------------------------------------------------------
// Measuring a run

const FIRST_FREQUENCY: SummaryTable<number | null> = {
  static: () => null,
  modal: (s) => s.modes[0]?.frequency ?? null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: () => null,
  transientThermal: () => null,
  fatigue: () => null,
}

const FIRST_LOAD_FACTOR: SummaryTable<number | null> = {
  static: () => null,
  modal: () => null,
  buckling: (s) => s.factors[0]?.factor ?? null,
  thermal: () => null,
  thermalStress: () => null,
  transientThermal: () => null,
  fatigue: () => null,
}

/** What a static solve measured for the criteria it can be judged by. */
const staticReadings = (s: StaticResults): CriterionReadings => {
  const factors = [s.peaks.safetyFactor.min, ...(s.connectors ?? []).map((c) => c.safetyFactor)]
  return {
    ...NO_READINGS,
    // A bolt weaker than the part governs, as in the verdict.
    targetSafetyFactor: { value: least(factors), floor: 1 },
    maxDisplacement: s.peaks.displacement.value,
  }
}

const least = (values: readonly (number | null)[]): number | null =>
  values.reduce((m, v) => (v === null ? m : m === null ? v : Math.min(m, v)), null)

const strainReading = (s: SummaryOf<"static">): CriterionReadings["maxPlasticStrain"] => {
  const strain = s.nonlinear?.plasticStrain ?? null
  return strain === null
    ? null
    : {
        value: strain.peak?.value ?? 0,
        limit: strain.limit.value,
        // Bodies held to their own limits: another may have strained more than the governing one.
        largest: strain.limit.from === "study" || s.bodies === undefined,
      }
}

/** Closed, separated, or null when the model cannot show it (bonded faces, no preloaded joint). */
const jointsClosed = (joints: NonNullable<SummaryOf<"static">["joints"]>): boolean | null =>
  joints.some((j) => j.state === "separated")
    ? false
    : joints.length === 0 || joints.some((j) => j.state === null)
      ? null
      : true

const READINGS: SummaryTable<CriterionReadings> = {
  static: (s) => {
    const own = staticReadings(s)
    const maxPlasticStrain = strainReading(s)
    return {
      ...own,
      noSeparation: jointsClosed(s.joints ?? []),
      maxPlasticStrain,
      // Judged by its plastic strain, a yielded part has no floor of 1 to keep.
      targetSafetyFactor: {
        value: own.targetSafetyFactor?.value ?? null,
        floor: maxPlasticStrain === null ? 1 : null,
      },
    }
  },
  modal: (s) => ({
    ...NO_READINGS,
    minFrequency: s.modes[0]?.frequency ?? null,
    avoid: s.modes.map((m) => m.frequency),
  }),
  buckling: (s) => ({
    ...NO_READINGS,
    minLoadFactor: least([s.factors[0]?.factor ?? null, s.preload.safetyFactor]),
  }),
  thermal: (s) => ({ ...NO_READINGS, maxTemperature: s.temperature.max.value }),
  thermalStress: (s) => ({
    ...staticReadings(s.static),
    maxTemperature: s.temperature.max.value,
  }),
  transientThermal: (s) => ({ ...NO_READINGS, maxTemperature: s.temperature.max.value }),
  fatigue: (s) => ({
    ...NO_READINGS,
    targetSafetyFactor: { value: s.safetyFactor, floor: 1 },
    minLife:
      s.blocks.length > 0
        ? null
        : {
            from: s.life.infinite ? Number.MAX_VALUE : (s.life.cycles ?? s.life.beyond ?? 0),
            to: s.life.cycles,
            judgedAt: s.required,
          },
  }),
}

/** A run's verdict as its candidate keeps it, with the criteria it was judged against. */
const keptVerdict = (
  { verdict, standards }: ResultSummary,
  criteria: KeptVerdict["criteria"],
  readings: CriterionReadings,
): KeptVerdict => ({
  pass: verdict.pass,
  headline: verdict.headline,
  missed: verdict.missed,
  belowStandard: standards?.state === "applied" ? (standards.blocking[0] ?? null) : null,
  criteria,
  readings,
})

/** The displacement at the goal's point, when the goal reads one; null value when off the part. */
const probeOf = (goal: Goal, solved: Solved): CandidateRecord["probe"] => {
  if (!("minimise" in goal) || goal.minimise !== "displacement" || goal.at === undefined)
    return null
  const at = goal.at
  const read = solved.probe({ cmd: "results.probe", at })
  const point =
    Result.isSuccess(read) && "at" in read.success && "vonMises" in read.success
      ? read.success
      : null
  // A point farther from the mesh than the probe reads inside is not on this version of the part.
  return {
    at,
    value: point === null || point.distance !== undefined ? null : point.displacementMagnitude,
  }
}

/** One run measured as candidate `n`. */
const measureRun = (
  study: Study,
  criteria: KeptVerdict["criteria"],
  goal: Goal,
  solved: Solved,
  n: number,
): CandidateRecord | null => {
  if (study.geometry.status === "none") return null
  const summary: ResultSummary = solved.summary
  const s = staticResultsOf(summary)
  const failed = summary.quality.checks.filter((c) => c.status === "fail")
  return {
    n,
    file: basename(study.geometry.source.path),
    sha256: study.geometry.source.sha256,
    finishedAt: solved.snapshot.finishedAt,
    trust: summary.quality.badge,
    untrusted: [...new Set(failed.map((c) => UNTRUSTED_BECAUSE[c.id]))],
    singularPeak: s !== null && s.peaks.vonMises.value === null && s.singularities.length > 0,
    massKg: partMassKg(study),
    safetyFactor: s?.peaks.safetyFactor.min ?? null,
    peakStress: s?.peaks.vonMises.value ?? null,
    displacement: s?.peaks.displacement.value ?? null,
    probe: probeOf(goal, solved),
    frequency: matchSummary(summary, FIRST_FREQUENCY),
    loadFactor: matchSummary(summary, FIRST_LOAD_FACTOR),
    motion: summary.verdict.motion,
    verdict: keptVerdict(summary, criteria, matchSummary(summary, READINGS)),
  }
}

const basename = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

// ---------------------------------------------------------------------------------------------
// The list

/** The limits a run of `study` is judged by now, a company minimum standing in for a missing target. */
const judgedBy = (core: Pick<Core, "standards">, study: Study): GoalLimits =>
  goalLimitsOf(withStandardTargets(study, core.standards).analysis)

/** The design loop as clients see it; null while the study has no goal. */
export const designState = (
  core: Pick<Core, "candidates" | "standards">,
  study: Study,
): DesignState | null => {
  const goal = study.analysis.goal
  return goal === undefined
    ? null
    : judgeCandidates(core.candidates.records, goal, judgedBy(core, study))
}

/**
 * The records with `record` in: in its version's place when that version was run before, else
 * last. Past the limit the oldest go, never the best.
 */
const withRecord = (
  records: readonly CandidateRecord[],
  record: CandidateRecord,
  best: number | null,
): readonly CandidateRecord[] => {
  const at = records.findIndex((r) => r.sha256 === record.sha256)
  const next =
    at === -1 ? [...records, record] : records.map((r, i) => (i === at ? { ...record, n: r.n } : r))
  let over = next.length - CANDIDATE_LIMIT
  return next.filter((r) => over <= 0 || r.n === best || r.n === record.n || over-- <= 0)
}

/**
 * A run of `study` finished as `results`: while the study has a goal, measure it and keep it as a
 * candidate. A sweep's variants are not versions of the part and never come here.
 */
export const recordCandidate = (
  core: Pick<Core, "candidates" | "standards">,
  study: Study,
  results: RunResults,
): void => {
  const goal = study.analysis.goal
  if (goal === undefined || study.geometry.status === "none") return
  const sha = study.geometry.source.sha256
  const known = core.candidates.records.find((r) => r.sha256 === sha)
  const record = measureRun(
    study,
    judgedBy(core, study).criteria,
    goal,
    results.solved,
    known?.n ?? core.candidates.next,
  )
  if (record === null) return
  const lastBest = designState(core, study)?.best ?? null
  core.candidates = {
    next: known === undefined ? core.candidates.next + 1 : core.candidates.next,
    records: withRecord(core.candidates.records, record, lastBest),
    lastBest,
    lastAgain: known !== undefined,
  }
}

/**
 * `summary` with where its run stands in the design loop, when the study has a goal and the run
 * is the candidate last recorded for its version.
 */
export const withStanding = (
  core: Pick<Core, "candidates" | "standards" | "timeline">,
  results: RunResults,
  summary: ResultSummary,
): ResultSummary => {
  const state = designState(core, core.timeline.present)
  if (state === null) return summary
  const finishedAt = results.solved.snapshot.finishedAt
  const record = core.candidates.records.find((r) => r.finishedAt === finishedAt)
  if (record === undefined) return summary
  const standing = standingOf(state, record.n, {
    before: core.candidates.lastBest,
    again: core.candidates.lastAgain,
  })
  return standing === null ? summary : { ...summary, design: standing }
}

// ---------------------------------------------------------------------------------------------
// Beside the study's file

/** `bracket.loadpath.json` → `bracket.loadpath.results/candidates.json`. */
const candidatesPathOf = (studyPath: string): string => `${resultsDirOf(studyPath)}/${FILE}`

/** candidates.json beside a study file; none when it is missing or damaged. */
export const readCandidates = async (core: Core, studyPath: string): Promise<Candidates> => {
  const path = candidatesPathOf(studyPath)
  const read = await Effect.runPromise(
    Effect.result(core.platform.files.readFileString(path, "utf8")),
  )
  if (Result.isFailure(read)) return NO_CANDIDATES
  const json = Result.try(() => JSON.parse(read.success) as unknown)
  if (Result.isFailure(json)) return NO_CANDIDATES
  const file = decodeOrError(CandidatesFileSchema, json.success, {
    what: path,
    code: "StudyFileInvalid",
  })
  if (Result.isFailure(file)) return NO_CANDIDATES
  const { next, lastBest, lastAgain = false, records } = file.success
  return { next, lastBest, lastAgain, records }
}

/** Write candidates.json beside the study file at `studyPath`; nothing to write, nothing written. */
export const writeCandidates = async (core: Core, studyPath: string): Promise<void> => {
  if (core.candidates.records.length === 0) return
  const { next, lastBest, lastAgain, records } = core.candidates
  const file = Schema.encodeSync(CandidatesFileSchema)({
    format: FORMAT,
    version: 1,
    next,
    lastBest,
    lastAgain,
    records: [...records],
  })
  await writeAtomically(core, candidatesPathOf(studyPath), `${JSON.stringify(file, null, 2)}\n`)
}

/**
 * Keep candidates.json beside the study's file, when it has one and `author` may write there. A
 * failed write only means it is not kept; the session still holds the list.
 */
export const keepCandidates = async (core: Core, author: Author): Promise<void> => {
  const file = fileOf(core.file)
  if (file === null) return
  if (Result.isFailure(await resolveWrite(core, candidatesPathOf(file.path), author))) return
  await writeCandidates(core, file.path)
}
