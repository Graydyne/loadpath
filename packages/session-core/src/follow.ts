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
  if (Result.isFailure(await resolveWrite(core, followPathOf(file.path), author))) return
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

/** How the watch waits for a file being written to settle, and checks for a change it missed. */
export interface FollowConfig {
  /** How long the file must stay the same before it is read. */
  readonly settleMs: number
  /**
   * How often the file's size and time are compared with the last ones looked at. The operating
   * system's watch can miss a change for good (macOS starts it a moment after it is asked for, and
   * drops events when busy); this check catches it.
   */
  readonly checkMs: number
}

export const DEFAULT_FOLLOW: FollowConfig = { settleMs: 400, checkMs: 2000 }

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

/** Size and modified time as one key; null while the file is not there (mid-rename). */
type Stamp = string | null

/** One look at the file: the stamp it ended on, and the bytes if they settled into whole STEP. */
interface Look {
  readonly stamp: Stamp
  readonly bytes: Uint8Array | null
}

/** One part file being followed, until `end`. */
interface Followed {
  readonly path: string
  readonly end: () => Promise<void>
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
  let followed: Followed | null = null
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

  const stamp = async (path: string): Promise<Stamp> => {
    const info = await Effect.runPromise(Effect.option(files.stat(path)))
    return Option.match(info, {
      onNone: () => null,
      onSome: (i) => `${String(i.size)}:${Option.getOrNull(i.mtime)?.getTime() ?? ""}`,
    })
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

  /**
   * Follow `path`: watch its folder, not the file (a CAD export often writes a new file and
   * renames it over), look once the watch is installed (a write may have landed before it), and
   * look again whenever the file's stamp is not the one last looked at.
   */
  const follow = (path: string): Followed => {
    const name = paths.basename(path)
    let ended = false
    let timer: ReturnType<typeof setTimeout> | undefined
    /** One look at a time; a change during a look asks for another when it ends. */
    let looking = false
    let again = false
    /** The stamp the last look ended on; undefined before the first look. */
    let lastStamp: Stamp | undefined
    /** Still following: `end` (from another call) has not run. */
    const live = (): boolean => !ended

    /** The file's bytes once it has stopped changing and reads as a whole STEP file. */
    const settled = async (): Promise<Look> => {
      let last: Stamp = null
      for (let n = 0; n < MAX_LOOKS && live(); n++) {
        const before = await stamp(path)
        await sleep(config.settleMs)
        last = await stamp(path)
        if (before === null || before !== last) continue
        const bytes = await Effect.runPromise(Effect.option(files.readFile(path)))
        if (Option.isSome(bytes) && isWholeStep(bytes.value))
          return { stamp: last, bytes: bytes.value }
      }
      return { stamp: last, bytes: null }
    }

    const look = async (): Promise<void> => {
      if (looking) {
        again = true
        return
      }
      looking = true
      do {
        again = false
        const { stamp: after, bytes } = await settled()
        if (ended) break
        lastStamp = after
        if (bytes === null) continue
        const sha = await sha256Of(bytes)
        if (!ended) seen(path, sha)
      } while (again && live())
      looking = false
    }

    /** An event for the file: look once it has been quiet for a settle time. */
    const schedule = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        void look()
      }, config.settleMs)
    }

    /** The check for a change the watch missed: the file's stamp is not the last one looked at. */
    const check = async (): Promise<void> => {
      if (looking || timer !== undefined) return
      const now = await stamp(path)
      if (!ended && now !== lastStamp) void look()
    }
    const checks = setInterval(() => void check(), config.checkMs)

    const fiber = Effect.runFork(
      files.watch(paths.dirname(path), { onReady: () => void look() }).pipe(
        Stream.filter((event) => paths.basename(event.path) === name),
        Stream.runForEach(() => Effect.sync(schedule)),
        // A host that cannot watch files: the study re-imports only when asked.
        Effect.catchCause(() =>
          Effect.sync(() => {
            if (ended) return
            clearInterval(checks)
            core.follow = { ...core.follow, watching: null }
            core.changed()
          }),
        ),
      ),
    )

    return {
      path,
      end: async () => {
        ended = true
        clearTimeout(timer)
        clearInterval(checks)
        await Effect.runPromise(Fiber.interrupt(fiber))
      },
    }
  }

  return {
    sync: () => {
      if (stopped) return
      const changed = core.follow.changed
      // The study has read the changed file (re-imported it): nothing is waiting any more.
      if (changed !== null && changed.sha256 === presentSha())
        core.follow = { ...core.follow, changed: null }
      const path = partPath()
      if (path !== (followed?.path ?? null)) {
        void followed?.end()
        followed = null
        core.follow = {
          ...core.follow,
          watching: path === null ? null : paths.basename(path),
          changed: null,
        }
        if (path !== null) followed = follow(path)
      }
      queueRerun()
    },
    stop: async () => {
      stopped = true
      const ending = followed
      followed = null
      await ending?.end()
    },
  }
}
