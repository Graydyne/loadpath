import {
  commandText,
  type GeometryImport,
  type LoadpathError,
  type PartOf,
  type PreviousRun,
  type Problem,
  type ResultSummary,
  type RunAnswered,
  type RunStage,
  type SolveIncrement,
  type StudyConverge,
  type StudyRun,
  type StudySweep,
  type SweepResult,
  type SweepRow,
  decodeCommand,
  errorReply,
  loadpathError,
  progressOf,
  sweepRow,
  ResultSummarySchema,
  SweepResultSchema,
} from "@loadpath/contracts"
import {
  type Study,
  analysisUnavailable,
  applyCommand,
  checkStudy,
  hasErrors,
  loadedGeometry,
  partUnits,
  standardsMoved,
} from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { type JobScope, startJob } from "./jobs.ts"
import { keepWithStudy } from "./kept-results.ts"
import { keptRunOf, previousFor } from "./last-run.ts"
import { type Solution, readyStudy } from "./services.ts"
import { keepPrevious } from "./compare.ts"
import { keepFollow, sha256Of } from "./follow.ts"
import { resolveRead } from "./paths.ts"
import { keepCandidates, recordCandidate, withStanding } from "./candidates.ts"
import { logRun, runRecordOf, withDiff } from "./run-log.ts"
import { importAt } from "./setup.ts"
import { type SolvedValue, rowFrom } from "./sweep-scale.ts"
import { type Call, type Core, type Outcome, attempt, failedRun, keptResults } from "./state.ts"

/*
 * study.run and study.sweep: check, mesh and solve as the session's job.
 */

/** Whether `study`'s mesh fits this machine (Solver.meshProblems); study.check reports these too. */
export const meshProblems = (core: Core, study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  return geometry === null ? [] : core.platform.solver.meshProblems(study, geometry)
}

/** Check, then analyse `study`. Errors: check problems, mesher or solver failures. */
const analyse = async (
  core: Core,
  study: Study,
  scope: JobScope,
  previous: PreviousRun | null,
  part?: PartOf,
): Promise<Outcome<Solution>> => {
  // A type this build cannot solve is its own error, not one problem among the check's.
  const unavailable = analysisUnavailable(study.analysis)
  if (unavailable !== null) return Result.fail(unavailable)
  const problems = [...checkStudy(study), ...meshProblems(core, study)]
  const ready = readyStudy(study)
  if (hasErrors(problems) || ready === null) {
    const errors = problems.filter((p) => p.severity === "error")
    return Result.fail(
      loadpathError(
        "CheckFailed",
        `The study is not ready to run: ${errors.map((p) => p.message).join(" ")}`,
        errors.map((p) => p.fix).join(" "),
        { problems },
      ),
    )
  }
  const asset = core.assets.of(study)
  if (asset === undefined) {
    return Result.fail(
      loadpathError(
        "NoGeometry",
        "The study's geometry file is not loaded in this session.",
        `Re-import it: ${commandText({ cmd: "geometry.import", path: study.geometry.status === "none" ? "part.step" : study.geometry.source.path })}.`,
      ),
    )
  }
  const workDir = await scope.dir()
  const onProgress = (stage: RunStage, withinStage: number, increment?: SolveIncrement) =>
    scope.progress(progressOf(stage, withinStage, part, increment))
  return attempt(
    core.platform.solver.solve({ ready, part: asset, workDir, onProgress, previous }),
    scope.signal,
  )
}

/**
 * Run the study, or answer with the results it already has: results made from this very study
 * (same setup and mesh settings) on the tools installed here would come out the same, so asking
 * again (as an agent does after a "still running:" reply) answers them without solving. Results
 * kept beside the study by other tools are solved again. A run in progress is attached to.
 * Answering starts no tool, so it is immediate however loaded the machine is. With `reimport`,
 * the part's file is read again first when its contents changed (reimportAndRun).
 */
export const runStudy = async (
  core: Core,
  command: StudyRun,
  call: Call,
): Promise<Outcome<RunAnswered>> => {
  if (command.reimport === true) {
    const changed = await partChanged(core)
    if (Result.isFailure(changed)) return Result.fail(changed.failure)
    if (changed.success !== null) return reimportAndRun(core, changed.success, call)
  }
  const results = core.results
  const study = core.timeline.present
  if (
    core.job.state === "idle" &&
    results.state === "fresh" &&
    results.results.study === study &&
    results.results.onTheseTools &&
    !standardsMoved(results.results.solved.summary, core.standards)
  )
    return Result.succeed({
      outcome: "alreadyFresh",
      summary: withStanding(
        core,
        results.results,
        withDiff(core, results.results, results.results.solved.summary),
      ),
    })
  const solved = await startJob(core, {
    kind: "run",
    answers: Schema.is(ResultSummarySchema),
    key: "",
    call,
    work: (scope) => solveWork(core, study, scope, call),
  })
  return Result.map(solved, (summary) => ({ outcome: "solved", summary }))
}

const noPartToReimport = (): LoadpathError =>
  loadpathError(
    "NoGeometry",
    "There is no part to read again.",
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

const partFileGone = (path: string): LoadpathError =>
  loadpathError(
    "FileNotFound",
    `The part's file is not at ${path} any more.`,
    `Import it from where it is now: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

/**
 * The import that reads the part's file again when its contents differ from the part the study
 * holds, in the unit it was read in before; null when they are the same (the part is up to date).
 */
const partChanged = async (core: Core): Promise<Outcome<GeometryImport | null>> => {
  const study = core.timeline.present
  if (study.geometry.status === "none") return Result.fail(noPartToReimport())
  const path = core.assets.of(study)?.stepPath ?? resolveRead(core, study.geometry.source.path)
  const units = partUnits(study)
  const command: GeometryImport = {
    cmd: "geometry.import",
    path,
    ...(units === undefined ? {} : { units }),
  }
  if (study.geometry.status !== "loaded") return Result.succeed(command)
  const bytes = await attempt(
    core.platform.files.readFile(path).pipe(Effect.mapError(() => partFileGone(path))),
  )
  if (Result.isFailure(bytes)) return Result.fail(bytes.failure)
  const sha = await sha256Of(bytes.success)
  return Result.succeed(sha === study.geometry.source.sha256 ? null : command)
}

/**
 * study.run {reimport}: one job that reads the part's file again (supports and loads re-match as
 * on any geometry.import), then solves. A target that did not re-match is a check error, so the
 * run stops with its fix and the re-imported part waits for a person or agent to confirm it.
 */
const reimportAndRun = async (
  core: Core,
  command: GeometryImport,
  call: Call,
): Promise<Outcome<RunAnswered>> => {
  const solved = await startJob(core, {
    kind: "run",
    answers: Schema.is(ResultSummarySchema),
    key: "reimport",
    call,
    work: async (scope) => {
      const imported = await importAt(core, command, command.path, call)
      if (Result.isFailure(imported)) return Result.fail(imported.failure)
      if (scope.signal.aborted) return Result.fail(cancelledLate())
      return solveWork(core, imported.success.study, scope, call)
    },
  })
  return Result.map(solved, (summary) => ({ outcome: "solved", summary }))
}

/** Solve `study`, the study as it was when the run was asked for, as the run's job. */
const solveWork = async (
  core: Core,
  study: Study,
  scope: JobScope,
  call: Call,
): Promise<Outcome<ResultSummary>> => {
  const outcome = await analyse(core, study, scope, previousFor(core.lastRun, study))
  // A cancelled run's outcome is the job's, not this one.
  if (scope.signal.aborted) return Result.fail(cancelledLate())
  if (Result.isFailure(outcome)) {
    // A refused check is an answer to the request, not a failed run: no run.failed event.
    if (outcome.failure._tag !== "CheckFailed") {
      core.results = failedRun(core.results, outcome.failure)
      core.emit(
        { type: "run.failed", author: call.author, error: errorReply(outcome.failure) },
        call.events,
      )
    }
    return Result.fail(outcome.failure)
  }
  scope.progress(progressOf("post", 1))
  core.lastRun = keptRunOf(study, outcome.success.summary)
  // The last good run becomes the previous one, kept to compare with (compare.ts).
  keepPrevious(core, keptResults(core.results))
  const results = {
    study,
    solved: outcome.success.publish(core.platform.now()),
    onTheseTools: true,
  }
  core.results = { state: "fresh", results }
  logRun(core, runRecordOf(study, results.solved.summary, results.solved.snapshot.finishedAt))
  recordCandidate(core, study, results)
  core.changed()
  await keepWithStudy(core, call.author)
  await keepFollow(core, call.author)
  await keepCandidates(core, call.author)
  // The run as it differs from the one before it, and where it stands against the goal.
  const summary = withStanding(core, results, withDiff(core, results, results.solved.summary))
  core.emit({ type: "run.finished", author: call.author, summary }, call.events)
  return Result.succeed(summary)
}

/** Never seen by a caller: the job's cancel path answers instead of a cancelled run's work. */
const cancelledLate = (): LoadpathError =>
  loadpathError("RunCancelled", "The run was cancelled.", "Ask the user before running again.")

const sweepTooLarge = (requested: number, limit: number): LoadpathError =>
  loadpathError(
    "SweepTooLarge",
    `This sweep has ${requested} runs; the limit is ${limit}.`,
    `Send at most ${limit} values per sweep (split it up), or ask the user to raise the limit (server option --sweep-limit).`,
    { limit, requested },
  )

/** The study with one item field set to a sweep value, never committed. */
const variantOf = (
  base: Study,
  item: string,
  field: string,
  value: unknown,
  call: Call,
): Outcome<Study> =>
  Result.flatMap(
    decodeCommand({ cmd: "item.update", id: item, patch: { [field]: value } }),
    (cmd) =>
      cmd.cmd === "item.update"
        ? Result.map(applyCommand(base, cmd, call.author), (a) => a.study)
        : Result.fail(loadpathError("InvalidCommand", "Unexpected command.", "Report this bug.")),
  )

/**
 * The study's own run when it is up to date and made here, as the row of the swept field's
 * current value ("100 N"); none otherwise.
 */
const freshRun = (core: Core, base: Study, item: string, field: string): SolvedValue[] => {
  const results = core.results
  if (results.state !== "fresh" || results.results.study !== base || !results.results.onTheseTools)
    return []
  const current: unknown = base.items.find((i) => i.id === item)?.command
  const typed =
    typeof current === "object" && current !== null && field in current
      ? Reflect.get(current, field)
      : undefined
  const text =
    typeof typed === "object" && typed !== null && "text" in typed && typeof typed.text === "string"
      ? typed.text
      : "the current value"
  return [{ value: text, study: base, summary: results.results.solved.summary }]
}

export const sweepStudy = (
  core: Core,
  command: StudySweep,
  call: Call,
): Promise<Outcome<SweepResult>> => {
  const limit = core.config.sweepLimit
  if (command.values.length > limit)
    return Promise.resolve(Result.fail(sweepTooLarge(command.values.length, limit)))
  const parameter = command.parameter
  if (!("item" in parameter)) {
    return Promise.resolve(
      Result.fail(
        loadpathError(
          "SolidCraftUnavailable",
          `Cannot vary the SolidCraft parameter "${parameter.solidcraft}": this session is not linked to SolidCraft.`,
          'Sweep a study item field instead, e.g. {"parameter": {"item": "load-1", "field": "value"}}.',
        ),
      ),
    )
  }
  const base = core.timeline.present
  return startJob(core, {
    kind: "sweep",
    answers: Schema.is(SweepResultSchema),
    key: JSON.stringify({ parameter, values: command.values }),
    call,
    work: async (scope) => {
      const rows: SweepRow[] = []
      const n = command.values.length
      // Runs a row can be made from: the study's own up-to-date run, then each value solved.
      const solved: SolvedValue[] = freshRun(core, base, parameter.item, parameter.field)
      for (const [i, value] of command.values.entries()) {
        const variant = variantOf(base, parameter.item, parameter.field, value, call)
        if (Result.isFailure(variant)) {
          rows.push({ value, ok: false, error: errorReply(variant.failure) })
          continue
        }
        const made = solved.reduce<SweepRow | null>(
          (row, s) => row ?? rowFrom(value, variant.success, s),
          null,
        )
        if (made !== null) {
          rows.push(made)
          continue
        }
        // A sweep's variants are not reruns of the study: none is compared with the last run.
        const outcome = await analyse(core, variant.success, scope, null, { index: i, of: n })
        if (scope.signal.aborted) return Result.fail(cancelledLate())
        if (Result.isFailure(outcome)) {
          rows.push({ value, ok: false, error: errorReply(outcome.failure) })
          continue
        }
        const summary = outcome.success.summary
        solved.push({ value, study: variant.success, summary })
        rows.push(sweepRow(value, summary, { kind: "solved" }))
      }
      return Result.succeed({ parameter, rows, limit })
    },
  })
}

/** A mesh study's steps, for its progress: two meshes made, then two solved. */
const CONVERGE_STEPS = 4

const noFreshResults = (): LoadpathError =>
  loadpathError(
    "MeshStudyUnavailable",
    "A mesh-independence study checks the study's up-to-date results, and there are none: the study has changed since its last run, or it has not been run here.",
    `Run it first (${commandText({ cmd: "study.run" })}), then check mesh independence.`,
  )

/**
 * study.converge: solve the up-to-date run on two more meshes and judge whether its numbers are
 * mesh independent. The run stays the same run: its summary gains the study and the check.
 */
export const convergeStudy = (
  core: Core,
  command: StudyConverge,
  call: Call,
): Promise<Outcome<ResultSummary>> => {
  const results = core.results
  const study = core.timeline.present
  if (results.state !== "fresh" || results.results.study !== study || !results.results.onTheseTools)
    return Promise.resolve(Result.fail(noFreshResults()))
  const asset = core.assets.of(study)
  if (asset === undefined) return Promise.resolve(Result.fail(noFreshResults()))
  const region = command.region ?? "part"
  const finer = command.finer ?? false
  const fresh = results.results
  return startJob(core, {
    kind: "converge",
    answers: Schema.is(ResultSummarySchema),
    key: JSON.stringify({ region, finer }),
    call,
    work: async (scope) => {
      const workDir = await scope.dir()
      // Four steps, in order: mesh both, then solve both; so progress never goes back.
      const onProgress = (mesh: 0 | 1, stage: RunStage, withinStage: number) =>
        scope.progress(
          progressOf(stage, withinStage, {
            index: (stage === "solving" ? CONVERGE_STEPS / 2 : 0) + mesh,
            of: CONVERGE_STEPS,
          }),
        )
      const outcome = await attempt(
        fresh.solved.converge({ part: asset, region, finer, workDir, onProgress }),
        scope.signal,
      )
      if (scope.signal.aborted) return Result.fail(cancelledLate())
      if (Result.isFailure(outcome)) return Result.fail(outcome.failure)
      // The same run, now with its mesh study; its fields are shared with the earlier Solved.
      const converged = { ...fresh, solved: outcome.success }
      core.results = { state: "fresh", results: converged }
      core.lastRun = keptRunOf(study, outcome.success.summary)
      // The same run, now with its mesh study: it takes its own place in the run log.
      logRun(
        core,
        runRecordOf(study, outcome.success.summary, outcome.success.snapshot.finishedAt),
        true,
      )
      // Its candidate too: the same version, measured again with its mesh study's verdict.
      recordCandidate(core, study, converged)
      core.changed()
      await keepWithStudy(core, call.author)
      await keepFollow(core, call.author)
      await keepCandidates(core, call.author)
      const summary = withStanding(
        core,
        converged,
        withDiff(core, converged, outcome.success.summary),
      )
      core.emit({ type: "run.finished", author: call.author, summary }, call.events)
      return Result.succeed(summary)
    },
  })
}
