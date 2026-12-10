import {
  type Author,
  commandText,
  type LoadpathError,
  type SessionEvent,
  type Opened,
  type Saved,
  type StudyCopied,
  type StudyCopy,
  type StudyOpen,
  type StudySave,
  loadpathError,
  OpenedSchema,
  type StandardsStamp,
} from "@loadpath/contracts"
import {
  type MarkupBook,
  type Study,
  attachGeometry,
  emptyBook,
  checkStudy,
  copyStudy as copySetup,
  fileRefusal,
  parseStudy,
  partUnits,
  serializeStudy,
  startTimeline,
  studyStandardsStamp,
} from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { dropRuns } from "./compare.ts"
import { startJob } from "./jobs.ts"
import {
  type KeptRead,
  readKeptResults,
  restoredResults,
  writeKeptResults,
} from "./kept-results.ts"
import { type KeptRun, readLastRun, writeLastRun } from "./last-run.ts"
import { NO_KEPT_FOLLOW, type KeptFollow, readFollow, writeFollow } from "./follow.ts"
import { type Candidates, NO_CANDIDATES } from "./candidate-list.ts"
import { readCandidates, writeCandidates } from "./candidates.ts"
import { readBook, writeBook } from "./markups.ts"
import { drawnOf } from "./services.ts"
import { partPathFromFile } from "./part-path.ts"
import { agentRead, resolveRead, resolveWrite } from "./paths.ts"
import {
  type Call,
  type Core,
  type FileEvent,
  type Outcome,
  type StudyFile,
  attempt,
  byteLength,
  fileOf,
  keptResults,
  reduceFile,
  resultsNote,
} from "./state.ts"
import { forFile, writeAtomically } from "./write.ts"
import { stampInForce } from "./standards.ts"

/*
 * study.save, study.open and study.copy. The file writing they share with the rest of the session
 * is write.ts.
 */

const noStudyPath = (): LoadpathError =>
  loadpathError(
    "NoStudyPath",
    "This study has not been saved yet, so there is no file to save over.",
    `Give a path: ${commandText({ cmd: "study.save", path: "bracket.loadpath.json" })}.`,
  )

export const saveStudy = async (
  core: Core,
  command: StudySave,
  { author }: Call,
): Promise<Outcome<Saved>> => {
  const path = command.path ?? fileOf(core.file)?.path
  if (path === undefined) return Result.fail(noStudyPath())
  const study = core.timeline.present
  // Saving over the open file is a write too: an agent may not overwrite a file it only opened.
  const target = await resolveWrite(core, path, author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  const written = await writeStudyAt(core, target.success, { author, results: true, study })
  if (Result.isFailure(written)) return Result.fail(written.failure)
  return Result.succeed({ path: target.success, bytes: written.success })
}

/**
 * Write the study as it is now to `target` with what lives beside it (notes, last run, and the
 * kept results when `results`), and mark it saved there. The study file is written whole or not
 * at all, so a crash mid-write leaves the last good one. Answers the study file's size in bytes.
 * study.save, autosave and a rename write through here.
 */
export const writeStudyAt = async (
  core: Core,
  target: string,
  options: {
    readonly author: Author
    readonly results: boolean
    /**
     * The study to write and mark saved, read by the caller before its first await (the path
     * check is one): a change landing after it stays unsaved.
     */
    readonly study: Study
  },
): Promise<Outcome<number>> => {
  const { study } = options
  const refused = fileRefusal(study)
  if (refused !== null) return Result.fail(refused)
  // The file records the company standards it is saved under, so reopening it can say they changed.
  const standards = stampInForce(core)
  const text = serializeStudy(forFile(core, study, target), standards)
  // The notes go first: if they cannot be written, neither is the study, and nothing is saved.
  if (core.markups.markups.length > 0) {
    const notes = await writeBook(core, target, core.markups, { author: options.author })
    if (Result.isFailure(notes)) return Result.fail(notes.failure)
  }
  const written = await writeAtomically(core, target, text)
  if (Result.isFailure(written)) return Result.fail(written.failure)
  if (core.lastRun !== null) {
    const kept = await writeLastRun(core, target, core.lastRun)
    if (Result.isFailure(kept)) return Result.fail(kept.failure)
  }
  // The run log and automatic re-runs, like the results, are a copy of what the session holds.
  if (core.runs.length > 0 || core.follow.autoRerun) await writeFollow(core, target)
  await writeCandidates(core, target)
  // The results go with the study, so it opens with them again. They are a copy of what the
  // session holds: if they cannot be written, the study is still saved and they stay open here.
  const results = keptResults(core.results)
  if (options.results && results !== null) await writeKeptResults(core, target, results)
  const file = { path: target, chosenBy: options.author.kind }
  core.file = reduceFile(core.file, { type: "saved", file, study })
  core.standardsRecorded = standards
  core.changed()
  return Result.succeed(byteLength(text))
}

const readStudyFile = (core: Core, file: string): Promise<Outcome<string>> =>
  attempt(
    core.platform.files
      .readFileString(file, "utf8")
      .pipe(
        Effect.mapError(() =>
          loadpathError(
            "FileNotFound",
            `There is no study file at ${file}.`,
            "Check the path; relative paths are resolved against the study folder.",
          ),
        ),
      ),
  )

/** A study read from a file, its part imported again when the part is still there. */
export interface Loaded {
  /** The file it was read from. */
  readonly path: string
  readonly study: Study
  readonly rematch: ReturnType<typeof attachGeometry>["report"] | null
  /** Why the study opened without its part, when it did. */
  readonly geometryNote: string | null
  /** The review notes beside the study's file (none for a copy with no file). */
  readonly markups: MarkupBook
  /** The last run kept beside the study's file, if any. */
  readonly lastRun: KeptRun | null
  /** The run log and automatic re-runs kept beside the study's file (follow.ts). */
  readonly follow: KeptFollow
  /** The design loop's candidates kept beside the study's file (candidates.ts). */
  readonly candidates: Candidates
  /** The results kept beside the study's file, read and checked; published when installed. */
  readonly results: KeptRead
  /** The company standards the file was saved under; null when none. */
  readonly standards: StandardsStamp | null
}

/**
 * Read and parse a study file, then import the part it names (relative to the file). Its notes
 * are read from beside `notesOf`: the file itself, or the file a recovery copy stands for.
 */
export const loadStudy = async (
  core: Core,
  path: string,
  notesOf: string | null,
  /**
   * Who asked: the part the study links to is read for them, so an agent's open is refused when
   * the part is outside its folders. "loadpath" for the session's own copies (samples, recovery,
   * a parked tab), which an agent did not choose.
   */
  reader: Author | "loadpath",
): Promise<Outcome<Loaded>> => {
  const text = await readStudyFile(core, path)
  if (Result.isFailure(text)) return Result.fail(text.failure)
  const parsed = parseStudy(text.success, path)
  if (Result.isFailure(parsed)) return Result.fail(parsed.failure)
  const markups = notesOf === null ? Result.succeed(emptyBook) : await readBook(core, notesOf)
  if (Result.isFailure(markups)) return Result.fail(markups.failure)
  let study = parsed.success
  let rematch = null
  let geometryNote: string | null = null
  // Puts a study read from a file on the part as loaded now; null while the part is not loaded.
  let attach: ((s: Study) => Study) | null = null
  if (study.geometry.status === "detached") {
    // The study file names its part; that path is the file's, not the agent's request.
    const stepPath = partPathFromFile(core.platform.path, path, study.geometry.source.path)
    if (reader !== "loadpath") {
      const allowed = await agentRead(core, stepPath, reader)
      if (Result.isFailure(allowed)) return Result.fail(allowed.failure)
    }
    const imported = await attempt(
      core.platform.mesher.importPart(stepPath, await core.scratch("import"), partUnits(study)),
    )
    if (Result.isSuccess(imported)) {
      const { index, tessellation } = imported.success
      core.assets.store(index.source.sha256, stepPath, tessellation)
      const drawn = drawnOf(tessellation)
      const attached = attachGeometry(study, index, undefined, drawn)
      study = attached.study
      rematch = attached.report
      attach = (s) => attachGeometry(s, index, undefined, drawn).study
    } else {
      geometryNote = `${imported.failure.message} The study is open without geometry; ${imported.failure.fix}`
    }
  }
  const lastRun = notesOf === null ? null : await readLastRun(core, notesOf)
  const follow = notesOf === null ? NO_KEPT_FOLLOW : await readFollow(core, notesOf)
  const candidates = notesOf === null ? NO_CANDIDATES : await readCandidates(core, notesOf)
  const results: KeptRead =
    notesOf === null ? { kind: "none" } : await readKeptResults(core, notesOf, attach)
  return Result.succeed({
    path,
    study,
    rematch,
    geometryNote,
    markups: markups.success,
    lastRun,
    follow,
    candidates,
    results,
    standards: studyStandardsStamp(text.success),
  })
}

/** Where an installed study came from: its file (which holds it), or restored unsaved changes. */
export type Origin =
  | { readonly type: "opened"; readonly file: StudyFile }
  | Extract<FileEvent, { readonly type: "restored" }>

/** Make a loaded study the session's: a fresh history, and the results kept with its file. */
export const installStudy = (
  core: Core,
  loaded: Loaded,
  origin: Origin,
  events: SessionEvent[],
): Opened => {
  const { study, rematch, geometryNote } = loaded
  core.timeline = startTimeline(study)
  core.file = reduceFile(core.file, origin.type === "opened" ? { ...origin, study } : origin)
  // Neither the last run nor the one before it describes the study being opened.
  dropRuns(core, keptResults(core.results))
  core.blobs.clear("results")
  core.results = restoredResults(core, loaded.results, study)
  core.markups = loaded.markups
  core.standardsRecorded = loaded.standards
  core.lastRun = loaded.lastRun
  core.runs = loaded.follow.runs
  core.candidates = loaded.candidates
  core.follow = {
    ...core.follow,
    autoRerun: loaded.follow.autoRerun,
    by: loaded.follow.by,
    changed: null,
  }
  core.changed()
  core.emit({ type: "study.changed", reason: "open" }, events)
  if (study.geometry.status === "loaded") core.emit({ type: "geometry.changed" }, events)
  if (rematch !== null) core.emit({ type: "selection.rematched", report: rematch }, events)
  const notes = [geometryNote, resultsNote(core.results)].filter((n) => n !== null)
  return {
    path: loaded.path,
    geometry: study.geometry.status,
    rematch,
    ...(notes.length === 0 ? {} : { note: notes.join(" ") }),
    problems: checkStudy(study),
  }
}

export const openStudy = (core: Core, command: StudyOpen, { author, events }: Call) => {
  const path = resolveRead(core, command.path)
  return startJob(core, {
    kind: "open",
    answers: Schema.is(OpenedSchema),
    key: path,
    call: { author, events },
    work: async (): Promise<Outcome<Opened>> => {
      const allowed = await agentRead(core, command.path, author)
      if (Result.isFailure(allowed)) return Result.fail(allowed.failure)
      const loaded = await loadStudy(core, path, path, author)
      if (Result.isFailure(loaded)) return Result.fail(loaded.failure)
      return Result.succeed(
        installStudy(
          core,
          loaded.success,
          { type: "opened", file: { path, chosenBy: author.kind } },
          events,
        ),
      )
    },
  })
}

const copyOverOpen = (path: string): LoadpathError =>
  loadpathError(
    "InvalidCommand",
    `${path} is the open study's own file; a copy needs a file of its own.`,
    `Give another path, e.g. ${commandText({ cmd: "study.copy", path: "bracket-copy.loadpath.json" })}.`,
    { path: ["path"] },
  )

/** "bracket-frequency" for ".../bracket-frequency.loadpath.json". */
const stemOf = (core: Core, file: string): string =>
  core.platform.path.basename(file).replace(/(\.loadpath)?\.json$/, "")

/**
 * study.copy: write the setup, as its new type accepts it, to a new file and open that file. The
 * copy keeps the history (it holds who set the material and named sets) and adds one entry saying
 * where it came from; like study.open, it starts a fresh undo history and has no results.
 */
export const copyStudy = async (
  core: Core,
  command: StudyCopy,
  { author, events }: Call,
): Promise<Outcome<StudyCopied>> => {
  // The study as the command found it, before the path check's await.
  const present = core.timeline.present
  const source = fileOf(core.file)
  const target = await resolveWrite(core, command.path, author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  if (source?.path === target.success) return Result.fail(copyOverOpen(target.success))
  const paths = core.platform.path
  const name = command.name ?? stemOf(core, target.success)
  const copied = copySetup(
    present,
    {
      name,
      from: source === null ? "an unsaved study" : paths.basename(source.path),
      ...(command.analysis === undefined ? {} : { analysis: command.analysis }),
    },
    author,
    new Date(core.platform.now()),
  )
  const refused = fileRefusal(copied.study)
  if (refused !== null) return Result.fail(refused)
  const study = forFile(core, copied.study, target.success)
  const written = await writeAtomically(core, target.success, serializeStudy(study))
  if (Result.isFailure(written)) return Result.fail(written.failure)
  // A copy beside a file a person chose stays in that person's folder, so an agent may save it.
  const chosenBy =
    source !== null && paths.dirname(source.path) === paths.dirname(target.success)
      ? source.chosenBy
      : author.kind
  const opened = installStudy(
    core,
    {
      path: target.success,
      study: copied.study,
      rematch: null,
      geometryNote: null,
      markups: emptyBook,
      lastRun: null,
      follow: NO_KEPT_FOLLOW,
      candidates: NO_CANDIDATES,
      results: { kind: "none" },
      standards: null,
    },
    { type: "opened", file: { path: target.success, chosenBy } },
    events,
  )
  return Result.succeed({
    path: target.success,
    name,
    analysis: copied.study.analysis.type,
    kept: copied.kept,
    dropped: copied.dropped,
    problems: opened.problems,
  })
}
