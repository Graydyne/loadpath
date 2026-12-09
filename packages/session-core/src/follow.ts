import {
  type Author,
  AuthorSchema,
  type FollowState,
  type RunRecord,
  RunRecordSchema,
  type StudyFollow,
  decodeOrError,
} from "@loadpath/contracts"
import { Effect, Fiber, Option, Result, Schema, Stream } from "effect"
import { resultsDirOf } from "./kept-results.ts"
import { resolveWrite } from "./paths.ts"
import { RUN_LOG_LENGTH } from "./run-log.ts"
import { type Call, type Core, type Outcome, fileOf } from "./state.ts"
import { writeAtomically } from "./write.ts"

/*
 * The study keeps up with its part's file. A CAD tool or an agent re-exports the STEP to the same
 * path; the session watches that file's folder, waits until the file has stopped changing and
 * reads as a whole STEP file, and compares its contents with the part the study holds. A real
 * change is offered as "re-import and re-run" (snapshot `follow.changed`, event part.changed), or
 * done on its own (study.run {reimport: true}) when study.follow turned that on. The re-import
 * re-matches supports and loads as geometry.import does, and anything that does not re-match
 * stops the run with its fix: nothing is guessed.
 *
 * Whether re-runs are automatic, and the run log the verdict diff reads (run-log.ts), are kept
 * beside the study in `<study>.loadpath.results/follow.json`, never in the study or its history.
 */

const FORMAT = "loadpath.follow"
const FILE = "follow.json"

const FollowFileSchema = Schema.Struct({
  format: Schema.Literal(FORMAT),
  version: Schema.Literal(1),
  autoRerun: Schema.Boolean,
  by: Schema.NullOr(AuthorSchema),
  runs: Schema.Array(RunRecordSchema),
})

/** What follow.json keeps for a study. */
export interface KeptFollow {
  readonly autoRerun: boolean
  readonly by: Author | null
  readonly runs: readonly RunRecord[]
}

export const NO_KEPT_FOLLOW: KeptFollow = { autoRerun: false, by: null, runs: [] }

/** `bracket.loadpath.json` → `bracket.loadpath.results/follow.json`. */
const followPathOf = (studyPath: string): string => `${resultsDirOf(studyPath)}/${FILE}`

/** follow.json beside a study file; none when it is missing or damaged (it only words a diff). */
export const readFollow = async (core: Core, studyPath: string): Promise<KeptFollow> => {
  const path = followPathOf(studyPath)
  const read = await Effect.runPromise(
    Effect.result(core.platform.files.readFileString(path, "utf8")),
  )
  if (Result.isFailure(read)) return NO_KEPT_FOLLOW
  const json = Result.try(() => JSON.parse(read.success) as unknown)
  if (Result.isFailure(json)) return NO_KEPT_FOLLOW
  const file = decodeOrError(FollowFileSchema, json.success, {
    what: path,
    code: "StudyFileInvalid",
  })
  if (Result.isFailure(file)) return NO_KEPT_FOLLOW
  const { autoRerun, by, runs } = file.success
  return { autoRerun, by, runs: runs.slice(-RUN_LOG_LENGTH) }
}

/** Write follow.json beside the study file at `studyPath`. */
export const writeFollow = (core: Core, studyPath: string): Promise<Outcome<void>> => {
  const { autoRerun, by } = core.follow
  const file = Schema.encodeSync(FollowFileSchema)({
    format: FORMAT,
    version: 1,
    autoRerun,
    by,
    runs: [...core.runs],
  })
  return writeAtomically(core, followPathOf(studyPath), `${JSON.stringify(file, null, 2)}\n`)
}

/**
 * Keep follow.json beside the study's file, when it has one and `author` may write there. A failed
 * write only means it is not kept; the session still follows.
 */
export const keepFollow = async (core: Core, author: Author): Promise<void> => {
  const file = fileOf(core.file)
  if (file === null) return
  if (Result.isFailure(resolveWrite(core, followPathOf(file.path), author))) return
  await writeFollow(core, file.path)
}

/** The follow state as clients see it. */
export const followState = (core: Core): FollowState => {
  const { autoRerun, by, watching, changed } = core.follow
  return {
    autoRerun,
    by,
    watching,
    changed: changed === null ? null : { file: changed.file, at: changed.at },
  }
}

/** study.follow: re-run on its own when the part's file changes, or only offer to. */
export const setFollow = async (
  core: Core,
  command: StudyFollow,
  { author }: Call,
): Promise<Outcome<FollowState>> => {
  core.follow = {
    ...core.follow,
    autoRerun: command.autoRerun,
    by: command.autoRerun ? author : null,
  }
  core.changed()
  await keepFollow(core, author)
  return Result.succeed(followState(core))
}

/** How the watch waits for a file being written to settle. */
export interface FollowConfig {
  /** How long the file must stay the same before it is read. */
  readonly settleMs: number
}

export const DEFAULT_FOLLOW: FollowConfig = { settleMs: 400 }

/** How many times a file is looked at before a write that never settles into STEP is let go. */
const MAX_LOOKS = 40

export interface Watcher {
  /** After any change: watch the present part's file, and re-run a change waiting for it. */
  readonly sync: () => void
  /** The session ends: stop watching. */
  readonly stop: () => Promise<void>
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** A whole STEP file: its header first and its end marker last (a partial write has neither). */
const isWholeStep = (bytes: Uint8Array): boolean => {
  const text = new TextDecoder()
  const head = text.decode(bytes.subarray(0, 64)).trimStart()
  const tail = text.decode(bytes.subarray(Math.max(0, bytes.byteLength - 256)))
  return head.startsWith("ISO-10303-21;") && tail.includes("END-ISO-10303-21;")
}

/** The contents' sha256 in hex, as the mesher fingerprints a part. */
export const sha256Of = async (bytes: Uint8Array): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/**
 * Watch the study's part file and act on its changes. `rerun` re-imports and re-runs as `author`
 * (the session sends study.run {reimport: true}).
 */
export const createWatcher = (
  core: Core,
  config: FollowConfig,
  rerun: (author: Author) => Promise<unknown>,
): Watcher => {
  const { files, path: paths } = core.platform
  let watched: { readonly path: string; readonly fiber: Fiber.Fiber<void> } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  /** The sha256 an automatic re-run was last started for: each change is re-run once. */
  let attempted: string | null = null

  const presentSha = (): string | null => {
    const g = core.timeline.present.geometry
    return g.status === "none" ? null : g.source.sha256
  }

  const partPath = (): string | null => {
    const study = core.timeline.present
    return study.geometry.status === "loaded" ? (core.assets.of(study)?.stepPath ?? null) : null
  }

  /** Size and modified time, as one key; null while the file is not there (mid-rename). */
  const stamp = async (path: string): Promise<string | null> => {
    const info = await Effect.runPromise(Effect.option(files.stat(path)))
    return Option.match(info, {
      onNone: () => null,
      onSome: (i) => `${String(i.size)}:${Option.getOrNull(i.mtime)?.getTime() ?? ""}`,
    })
  }

  /** The file's bytes once it has stopped changing and reads as a whole STEP file; else null. */
  const settled = async (path: string): Promise<Uint8Array | null> => {
    for (let look = 0; look < MAX_LOOKS; look++) {
      if (stopped || watched?.path !== path) return null
      const before = await stamp(path)
      await sleep(config.settleMs)
      const after = await stamp(path)
      if (before === null || before !== after) continue
      const bytes = await Effect.runPromise(Effect.option(files.readFile(path)))
      if (Option.isSome(bytes) && isWholeStep(bytes.value)) return bytes.value
    }
    return null
  }

  const queueRerun = (): void => {
    const { autoRerun, by, changed } = core.follow
    if (!autoRerun || by === null || changed === null || attempted === changed.sha256) return
    if (core.job.state !== "idle") return // sync() comes back when the job ends
    attempted = changed.sha256
    // Not from inside the change that called sync(): the run starts once that has settled.
    setTimeout(() => {
      if (stopped || core.job.state !== "idle" || core.follow.changed === null) return
      void rerun(by)
    }, 0)
  }

  const seen = (path: string, sha: string): void => {
    if (sha === presentSha()) {
      if (core.follow.changed === null) return
      core.follow = { ...core.follow, changed: null }
      core.changed()
      return
    }
    if (core.follow.changed?.sha256 === sha) return
    const file = paths.basename(path)
    core.follow = { ...core.follow, changed: { file, at: core.platform.now(), sha256: sha } }
    core.changed()
    core.emit({ type: "part.changed", file, autoRerun: core.follow.autoRerun })
    queueRerun()
  }

  const look = async (path: string): Promise<void> => {
    const bytes = await settled(path)
    if (bytes === null) return
    const sha = await sha256Of(bytes)
    if (!stopped && watched?.path === path) seen(path, sha)
  }

  const schedule = (path: string): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void look(path), config.settleMs)
  }

  const unwatch = (): void => {
    clearTimeout(timer)
    if (watched !== null) Effect.runFork(Fiber.interrupt(watched.fiber))
    watched = null
  }

  /** Watch the folder, not the file: a CAD export often writes a new file and renames it over. */
  const watch = (path: string): void => {
    const name = paths.basename(path)
    const fiber = Effect.runFork(
      files.watch(paths.dirname(path)).pipe(
        Stream.filter((event) => paths.basename(event.path) === name),
        Stream.runForEach(() => Effect.sync(() => schedule(path))),
        // A host that cannot watch files: the study re-imports only when asked.
        Effect.catchCause(() =>
          Effect.sync(() => {
            if (watched?.path !== path) return
            core.follow = { ...core.follow, watching: null }
            core.changed()
          }),
        ),
      ),
    )
    watched = { path, fiber }
  }

  return {
    sync: () => {
      if (stopped) return
      const changed = core.follow.changed
      // The study has read the changed file (re-imported it): nothing is waiting any more.
      if (changed !== null && changed.sha256 === presentSha())
        core.follow = { ...core.follow, changed: null }
      const path = partPath()
      if (path !== (watched?.path ?? null)) {
        unwatch()
        core.follow = {
          ...core.follow,
          watching: path === null ? null : paths.basename(path),
          changed: null,
        }
        if (path !== null) watch(path)
      }
      queueRerun()
    },
    stop: async () => {
      stopped = true
      const fiber = watched?.fiber
      clearTimeout(timer)
      watched = null
      if (fiber !== undefined) await Effect.runPromise(Fiber.interrupt(fiber))
    },
  }
}
