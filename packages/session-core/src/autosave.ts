import type { Author } from "@loadpath/contracts"
import { Effect, Result } from "effect"
import { writeStudyAt } from "./files.ts"
import { writeBytes } from "./write.ts"
import { sessionEnded } from "./life.ts"
import { cleanName, freeName, studyFileName } from "./projects/names.ts"
import { resolveWrite } from "./paths.ts"
import {
  type Core,
  type Outcome,
  type RecoveryClock,
  fileOf,
  reduceFile,
  savedOf,
} from "./state.ts"

/*
 * Autosave: a study with a file is written to it after every change, so "unsaved" is never a
 * state a person has to manage. A study that has a part but no file yet gets a home first: a file
 * in the projects folder named after its part, with the part copied in beside it, so the project
 * does not depend on where the STEP file was downloaded.
 *
 * Writing never touches the history, so undo and redo work as before; an undo is a change and is
 * written too. The study file is written whole or not at all (writeStudyAt), and the session
 * awaits the write before it answers a command, so a crash after a reply loses nothing.
 *
 * Not written: an empty study (no part; the recovery copy keeps it), a study being opened (it is
 * about to be replaced), and a file an agent opened from outside the folders it may write (the
 * same rule as study.save; the recovery copy keeps those changes).
 */

export interface AutosaveConfig {
  /** The projects folder now (the person may change it while the app runs). */
  readonly folder: () => string
  /** How long after a change made outside a command (a job ending) the study is written. */
  readonly debounceMs: number
  /** Whether the study is not to be written now (a script's tab: workspace.ts). Default: never. */
  readonly unkept?: () => boolean
  readonly clock: RecoveryClock
}

export interface Autosave {
  /** The study changed: write it after the debounce, unless a command's flush writes it first. */
  readonly schedule: () => void
  /**
   * Write the study now if it has changes its file lacks; give it a home first if it has a part
   * but no file (`name`, when given, names that home). Answers the study file, or null for none.
   */
  readonly flush: (name?: string) => Promise<string | null>
  /**
   * Move the study's file to `to`: write any change first, then `move` renames the files on disk
   * (nothing is written between), then the study's file is `to`. A study with no file is left.
   */
  readonly relocate: (
    to: string,
    move: (from: string) => Promise<Outcome<void>>,
  ) => Promise<Outcome<void>>
  /**
   * The session ends: a change its file lacks is written one last time, only if that file is still
   * there (a project moved to the Trash stays there); then the write in progress finishes, and
   * nothing is written after this resolves.
   */
  readonly stop: () => Promise<void>
}

/** Who a write is made for: whoever chose the file, so an agent's file stays an agent's. */
const writer = (kind: Author["kind"]): Author =>
  kind === "human" ? { kind: "human", name: "Loadpath" } : { kind: "agent", name: "Loadpath" }

const same = (a: Uint8Array, b: Uint8Array) =>
  a.byteLength === b.byteLength && a.every((x, i) => x === b[i])

export const createAutosave = (core: Core, config: AutosaveConfig): Autosave => {
  const { files, path } = core.platform
  let cancelTimer: (() => void) | null = null
  // One write at a time, in order; once stopped, none is queued.
  let queue: Promise<string | null> = Promise.resolve(null)
  let state: "writing" | "stopped" = "writing"
  const stopTimer = () => {
    cancelTimer?.()
    cancelTimer = null
  }

  const exists = (file: string) =>
    Effect.runPromise(files.exists(file).pipe(Effect.orElseSucceed(() => false)))

  const bytesAt = (file: string) =>
    Effect.runPromise(
      files.readFile(file).pipe(
        Effect.map((b): Uint8Array | null => b),
        Effect.orElseSucceed(() => null),
      ),
    )

  /** A file in the projects folder for a study with a part, its part copied there first. */
  const home = async (name: string | undefined): Promise<string | null> => {
    const study = core.timeline.present
    if (study.geometry.status !== "loaded") return null
    const folder = config.folder()
    const asset = core.assets.of(study)
    const step = asset?.stepPath ?? null
    const local = step !== null && path.dirname(step) === folder
    const stepBytes = step === null || local ? null : await bytesAt(step)
    const base = cleanName(name ?? study.name ?? path.basename(study.geometry.source.path))
    const taken = async (candidate: string) => {
      if (await exists(path.join(folder, studyFileName(candidate)))) return true
      if (stepBytes === null) return false
      const there = await bytesAt(path.join(folder, `${candidate}.step`))
      return there !== null && !same(there, stepBytes)
    }
    const chosen = name === undefined ? await freeName(base, taken) : base
    if (name !== undefined && (await taken(chosen))) return null
    if (step !== null && stepBytes !== null) {
      const copy = path.join(folder, `${chosen}.step`)
      const written = await writeBytes(core, copy, stepBytes)
      if (Result.isFailure(written)) {
        console.warn(`Could not copy the part into the projects folder: ${written.failure.message}`)
        return null
      }
      core.assets.move(study.geometry.source.sha256, copy)
    }
    return path.join(folder, studyFileName(chosen))
  }

  const settle = async (name: string | undefined): Promise<string | null> => {
    if (config.unkept?.() === true) return fileOf(core.file)?.path ?? null
    // A study being opened or imported is about to be replaced; its job's end writes it.
    if (core.job.state === "busy" && (core.job.kind === "open" || core.job.kind === "import"))
      return fileOf(core.file)?.path ?? null
    const present = core.timeline.present
    const file = fileOf(core.file)
    if (file !== null && savedOf(core.file) === present) return file.path
    const target = file?.path ?? (await home(name))
    if (target === null) return null
    const author = writer(file?.chosenBy ?? "human")
    if (Result.isFailure(await resolveWrite(core, target, author))) return null
    // A run keeps its results beside the file as it ends (keepWithStudy); only a study getting
    // its first file brings results that are not there yet.
    const written = await writeStudyAt(core, target, {
      author,
      results: file === null,
      study: present,
    })
    if (Result.isFailure(written)) {
      console.warn(`Could not save ${target}: ${written.failure.message}`)
      return null
    }
    return target
  }

  const flush = (name?: string): Promise<string | null> => {
    stopTimer()
    if (state === "stopped") return queue.then(() => null)
    const next = queue.then(() => settle(name))
    queue = next.catch(() => null)
    return next
  }

  const relocate = (
    to: string,
    move: (from: string) => Promise<Outcome<void>>,
  ): Promise<Outcome<void>> => {
    if (state === "stopped") return Promise.resolve(Result.fail(sessionEnded()))
    // Settled first, then the file read once, before the move is awaited.
    const next = queue
      .then(() => settle(undefined))
      .then(async (): Promise<Outcome<void>> => {
        const file = fileOf(core.file)
        const saved = savedOf(core.file)
        if (file === null || saved === null) return Result.succeed(undefined)
        const moved = await move(file.path)
        if (Result.isFailure(moved)) return moved
        core.file = reduceFile(core.file, {
          type: "saved",
          file: { ...file, path: to },
          study: saved,
        })
        core.changed()
        return Result.succeed(undefined)
      })
    queue = next.then(
      () => null,
      () => null,
    )
    return next
  }

  return {
    schedule: () => {
      if (state === "stopped") return
      stopTimer()
      cancelTimer = config.clock.after(config.debounceMs, () => flush())
    },
    flush,
    relocate,
    stop: async () => {
      stopTimer()
      if (state === "stopped") return queue.then(() => undefined)
      state = "stopped"
      const file = fileOf(core.file)
      const last = queue.then(async () =>
        file !== null && (await exists(file.path)) ? settle(undefined) : null,
      )
      queue = last.catch(() => null)
      await queue
    },
  }
}
