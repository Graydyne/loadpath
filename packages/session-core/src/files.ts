import {
  commandText,
  type LoadpathError,
  type SessionEvent,
  type Opened,
  type Saved,
  type StudyOpen,
  type StudySave,
  loadpathError,
} from "@loadpath/contracts"
import {
  type Study,
  attachGeometry,
  checkStudy,
  parseStudy,
  serializeStudy,
  startTimeline,
} from "@loadpath/study"
import { Effect, type PlatformError, Result } from "effect"
import { startJob } from "./jobs.ts"
import { drawnOf } from "./services.ts"
import { resolveRead, resolveWrite, studyDir } from "./paths.ts"
import {
  type Call,
  type Core,
  type FileEvent,
  NO_RESULTS,
  type Outcome,
  type StudyFile,
  attempt,
  byteLength,
  fileOf,
  reduceFile,
} from "./state.ts"

/*
 * study.save and study.open, and the file writing report.export shares.
 */

/** The study with its geometry path written relative to the file it is saved in. */
export const forFile = (core: Core, study: Study, file: string): Study => {
  if (study.geometry.status === "none") return study
  const paths = core.platform.path
  const absolute =
    core.assets.of(study)?.stepPath ?? paths.resolve(studyDir(core), study.geometry.source.path)
  const path = paths.relative(paths.dirname(file), absolute) || absolute
  return { ...study, geometry: { ...study.geometry, source: { ...study.geometry.source, path } } }
}

/** The host's own words for a file error (the operating system's message). */
const reasonOf = (error: PlatformError.PlatformError): string =>
  error.cause instanceof Error ? error.cause.message : error.message

/** Write `text` to `target`, creating its folder. */
export const writeText = (core: Core, target: string, text: string): Promise<Outcome<void>> =>
  writeBytes(core, target, new TextEncoder().encode(text))

/** Write `bytes` to `target`, creating its folder. */
export const writeBytes = (
  core: Core,
  target: string,
  bytes: Uint8Array,
): Promise<Outcome<void>> => {
  const { files, path } = core.platform
  return attempt(
    files.makeDirectory(path.dirname(target), { recursive: true }).pipe(
      Effect.andThen(files.writeFile(target, bytes)),
      Effect.mapError((error) =>
        loadpathError(
          "WriteFailed",
          `Could not write ${target}: ${reasonOf(error)}.`,
          "Choose a folder you can write to.",
        ),
      ),
    ),
  )
}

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
  // Saving over the open file is a write too: an agent may not overwrite a file it only opened.
  const target = resolveWrite(core, path, author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  // The study written is the study marked saved: a change landing during the write stays unsaved.
  const study = core.timeline.present
  const text = serializeStudy(forFile(core, study, target.success))
  const written = await writeText(core, target.success, text)
  if (Result.isFailure(written)) return Result.fail(written.failure)
  const file = { path: target.success, chosenBy: author.kind }
  core.file = reduceFile(core.file, { type: "saved", file, study })
  core.changed()
  return Result.succeed({ path: target.success, bytes: byteLength(text) })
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
}

/** Read and parse a study file, then import the part it names (relative to the file). */
export const loadStudy = async (core: Core, path: string): Promise<Outcome<Loaded>> => {
  const text = await readStudyFile(core, path)
  if (Result.isFailure(text)) return Result.fail(text.failure)
  const parsed = parseStudy(text.success, path)
  if (Result.isFailure(parsed)) return Result.fail(parsed.failure)
  let study = parsed.success
  let rematch = null
  let geometryNote: string | null = null
  if (study.geometry.status === "detached") {
    // The study file names its part; that path is the file's, not the agent's request.
    const paths = core.platform.path
    const stepPath = paths.resolve(paths.dirname(path), study.geometry.source.path)
    const imported = await attempt(
      core.platform.mesher.importPart(stepPath, await core.scratch("import")),
    )
    if (Result.isSuccess(imported)) {
      const { index, tessellation } = imported.success
      core.assets.store(index.source.sha256, stepPath, tessellation)
      const attached = attachGeometry(study, index, undefined, drawnOf(tessellation))
      study = attached.study
      rematch = attached.report
    } else {
      geometryNote = `${imported.failure.message} The study is open without geometry; ${imported.failure.fix}`
    }
  }
  return Result.succeed({ path, study, rematch, geometryNote })
}

/** Where an installed study came from: its file (which holds it), or restored unsaved changes. */
export type Origin =
  | { readonly type: "opened"; readonly file: StudyFile }
  | Extract<FileEvent, { readonly type: "restored" }>

/** Make a loaded study the session's: a fresh history, no results. */
export const installStudy = (
  core: Core,
  loaded: Loaded,
  origin: Origin,
  events: SessionEvent[],
): Opened => {
  const { study, rematch, geometryNote } = loaded
  core.timeline = startTimeline(study)
  core.file = reduceFile(core.file, origin.type === "opened" ? { ...origin, study } : origin)
  core.results = NO_RESULTS
  core.blobs.clear("results")
  core.changed()
  core.emit({ type: "study.changed", reason: "open" }, events)
  if (study.geometry.status === "loaded") core.emit({ type: "geometry.changed" }, events)
  if (rematch !== null) core.emit({ type: "selection.rematched", report: rematch }, events)
  return {
    path: loaded.path,
    geometry: study.geometry.status,
    rematch,
    ...(geometryNote === null ? {} : { note: geometryNote }),
    problems: checkStudy(study),
  }
}

export const openStudy = (core: Core, command: StudyOpen, { author, events }: Call) => {
  const path = resolveRead(core, command.path)
  return startJob(core, {
    kind: "open",
    key: path,
    call: { author, events },
    work: async (): Promise<Outcome<Opened>> => {
      const loaded = await loadStudy(core, path)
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
