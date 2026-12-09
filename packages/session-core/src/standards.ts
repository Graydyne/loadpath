import {
  type LoadpathError,
  type StandardsInForce,
  type StandardsSnapshot,
  type StandardsStamp,
  type StandardsUse,
  STANDARDS_FILE_NAMES,
  loadpathError,
  fileName,
  notApplied,
  parseStandards,
  standardsChange,
} from "@loadpath/contracts"
import { type Study, judgeSummary, unjudged, withStandardTargets } from "@loadpath/study"
import { type Context, Effect, Result } from "effect"
import { sha256Of } from "./follow.ts"
import type { Solution, Solved, Solver } from "./services.ts"
import { type Call, type Core, type Outcome, attempt, fileOf } from "./state.ts"

/*
 * Company standards (loadpath.standards.json) for the session: which file is in force (the one the
 * person chose, else the first found walking up from the study's folder), read and decoded at this
 * boundary, and every result the solver gives judged against it. A file with an error leaves
 * built-in defaults in force and says why, once, in the snapshot.
 */

/** The study's folder: its file's, else the session's study folder. */
const studyFolder = (core: Core): string => {
  const file = fileOf(core.file)
  return file === null ? core.config.workDir : core.platform.path.dirname(file.path)
}

const exists = (core: Core, file: string): Promise<boolean> =>
  Effect.runPromise(core.platform.files.exists(file).pipe(Effect.orElseSucceed(() => false)))

/** The first standards file in `folder` or any folder above it; null when there is none. */
const findStandards = async (core: Core, folder: string): Promise<string | null> => {
  const paths = core.platform.path
  let dir = paths.resolve(folder)
  for (;;) {
    for (const name of STANDARDS_FILE_NAMES) {
      const candidate = paths.join(dir, name)
      if (await exists(core, candidate)) return candidate
    }
    const up = paths.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

const unreadable = (file: string): LoadpathError =>
  loadpathError(
    "StandardsFileInvalid",
    `The company standards file ${file} could not be read.`,
    "Check that the file exists and that you may read it, or choose another in settings.",
  )

/** Read and decode the standards file at `file`. */
const readStandards = async (
  core: Core,
  file: string,
  chosen: boolean,
): Promise<StandardsInForce> => {
  const bytes = await attempt(
    core.platform.files.readFile(file).pipe(Effect.mapError(() => unreadable(file))),
  )
  if (Result.isFailure(bytes))
    return {
      state: "error",
      path: file,
      chosen,
      message: bytes.failure.message,
      field: null,
      plain: notApplied(`Loadpath could not read ${fileName(file)}`),
      fix: bytes.failure.fix,
    }
  const text = new TextDecoder().decode(bytes.success)
  const rules = parseStandards(text, file)
  if (Result.isFailure(rules))
    return {
      state: "error",
      path: file,
      chosen,
      message: rules.failure.error.message,
      field: rules.failure.field,
      plain: rules.failure.plain,
      fix: rules.failure.error.fix,
    }
  return {
    state: "applied",
    path: file,
    chosen,
    rules: rules.success,
    stamp: {
      name: rules.success.name,
      version: rules.success.version,
      fingerprint: await sha256Of(bytes.success),
    },
  }
}

/** Same standards: same file, same bytes (or the same error). */
const sameInForce = (a: StandardsInForce, b: StandardsInForce): boolean =>
  a.state === "applied" && b.state === "applied"
    ? a.path === b.path && a.chosen === b.chosen && a.stamp.fingerprint === b.stamp.fingerprint
    : a.state === "error" && b.state === "error"
      ? a.path === b.path && a.message === b.message
      : a.state === b.state

/**
 * Look again for the standards in force: the chosen file, else the first above the study's folder.
 * Cheap (a few `exists` and one read), so it runs before every command that judges or saves.
 */
export const refreshStandards = async (core: Core): Promise<void> => {
  const choice = core.standardsChoice
  const file = choice ?? (await findStandards(core, studyFolder(core)))
  const next: StandardsInForce =
    file === null ? { state: "none" } : await readStandards(core, file, choice !== null)
  if (sameInForce(core.standards, next)) return
  core.standards = next
  core.changed()
  core.emit({ type: "standards.changed" })
}

/**
 * Look now, then every `checkMs`, so a standards file the person edits, adds or removes applies
 * with no command in between. Returns the stop.
 */
export const watchStandards = (core: Core, checkMs: number): (() => void) => {
  void refreshStandards(core)
  const checks = setInterval(() => void refreshStandards(core), checkMs)
  return () => clearInterval(checks)
}

/** The stamp of the standards in force, as a study file records it; null when none apply. */
export const stampInForce = (core: Core): StandardsStamp | null =>
  core.standards.state === "applied" ? core.standards.stamp : null

export const standardsSnapshot = (core: Core): StandardsSnapshot => ({
  inForce: core.standards,
  changed: standardsChange(core.standardsRecorded, core.standards),
})

/** standards.use: follow the chosen file (or find one again), on this session. */
export const useStandards = async (
  core: Core,
  command: StandardsUse,
  _call: Call,
): Promise<Outcome<StandardsSnapshot>> => {
  core.standardsChoice =
    command.path === null ? null : core.platform.path.resolve(core.config.workDir, command.path)
  await refreshStandards(core)
  core.changed()
  return Result.succeed(standardsSnapshot(core))
}

// ---------------------------------------------------------------------------------------------
// Judging the solver's results

type SolverService = Context.Service.Shape<typeof Solver>

/** The solver's own run behind each judged one: what its reads of another run (compare) know. */
const RAW = new WeakMap<Solved, Solved>()
const rawOf = (solved: Solved): Solved => RAW.get(solved) ?? solved

/** A published run whose summary is judged against `inForce`, its mesh studies too. */
const judgedSolved = (raw: Solved, study: Study, inForce: StandardsInForce): Solved =>
  shownAs(raw, judgeSummary(raw.summary, study, inForce), study, () => inForce)

/**
 * `raw` showing `summary`; a mesh study of it is judged against the standards `inForce` gives
 * when it is made.
 */
const shownAs = (
  raw: Solved,
  summary: Solved["summary"],
  study: Study,
  inForce: () => StandardsInForce,
): Solved => {
  const judged: Solved = {
    ...raw,
    summary,
    snapshot: { ...raw.snapshot, summary },
    render: (command, previous) =>
      raw.render(command, previous === undefined ? undefined : rawOf(previous)),
    converge: (input) => Effect.map(raw.converge(input), (s) => judgedSolved(s, study, inForce())),
  }
  RAW.set(judged, raw)
  return judged
}

const judgedSolution = (raw: Solution, study: Study, inForce: StandardsInForce): Solution => ({
  summary: judgeSummary(raw.summary, study, inForce),
  publish: (finishedAt) => judgedSolved(raw.publish(finishedAt), study, inForce),
})

/**
 * The solver, judging every result against the standards in force when it starts: a study without
 * a target is solved with the company's minimum, and the summary says where the study departs
 * from the standards. A kept run is handed back to the solver as the solver wrote it, and shown as
 * it was judged when it ran: if the standards changed since, the snapshot says so (stale).
 */
export const judgedSolver = (
  solver: SolverService,
  standards: {
    /** The standards in force now. */
    readonly now: () => StandardsInForce
    /** The standards file read again, as a run starts: it may have been edited since. */
    readonly fresh: () => Promise<StandardsInForce>
  },
): SolverService => ({
  ...solver,
  solve: (input) =>
    Effect.flatMap(Effect.promise(standards.fresh), (inForce) => {
      const study = input.ready.study
      const ready = { ...input.ready, study: withStandardTargets(study, inForce) }
      return Effect.map(solver.solve({ ...input, ready }), (s) => judgedSolution(s, study, inForce))
    }),
  restore: (input) => {
    const study = input.ready.study
    const ready = { ...input.ready, study: withStandardTargets(study, standards.now()) }
    return Result.map(solver.restore({ ...input, ready, summary: unjudged(input.summary) }), (s) =>
      shownAs(s, input.summary, study, standards.now),
    )
  },
})
