import {
  type Author,
  type LoadpathError,
  type Opened,
  type RecoveryOffer,
  type SessionEvent,
  loadpathError,
  OpenedSchema,
} from "@loadpath/contracts"
import { type Study, serializeStudy } from "@loadpath/study"
import { Effect, Option, Result, Schema } from "effect"
import { installStudy, loadStudy } from "./files.ts"
import { forFile, writeText } from "./write.ts"
import { startJob } from "./jobs.ts"

/** Unsaved changes are restored from the app's prompt, by its user. */
const RESTORER: Author = { kind: "human", name: "You" }
import { type Core, type Outcome, type RecoveryConfig, attempt, fileOf, savedOf } from "./state.ts"

/*
 * Recovery copies: while the study has unsaved changes, a copy of it (an ordinary v2 study file)
 * is written to the recovery folder, debounced, with a small record naming its study folder, its
 * study file and when it was written. A later launch on the same study folder offers the newest
 * copy that is newer than its study file. Saving, or undoing back to the saved study, deletes this
 * session's copy; so does an explicit discard.
 *
 * The write decision and its wipe guard are adapted from Pascal Editor's autosave
 * (`decideExitFlush` and `isSuspiciousNodeDrop` in packages/editor/src/hooks/use-auto-save.ts,
 * MIT): a write never replaces a copy that has a part with one that has none, and nothing is
 * written while a study is being opened.
 */

const COPY = ".loadpath.json"
const RECORD = ".recovery.json"

const RecordSchema = Schema.Struct({
  /** The study folder of the session that wrote it: only that folder's launches offer it. */
  workDir: Schema.String,
  file: Schema.NullOr(Schema.String),
  savedAt: Schema.String,
})
type CopyRecord = typeof RecordSchema.Type
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(RecordSchema))
const encodeRecord = Schema.encodeSync(Schema.fromJsonString(RecordSchema))

/** Whether going from `before` to `after` drops the part: the accident the guard refuses. */
export const dropsGeometry = (before: Study, after: Study): boolean =>
  before.geometry.status !== "none" && after.geometry.status === "none"

export type RecoveryStep = "delete" | "skip-loading" | "unchanged" | "blocked-empty" | "write"

/** What the recovery writer may do with the study as it is now. Pure, so the guard is testable. */
export const decideRecoveryWrite = (state: {
  /** The study has changes its file does not hold. */
  readonly unsaved: boolean
  /** A study is being opened: the present study is about to be replaced. */
  readonly loading: boolean
  /** The study in this session's copy (or the one let go by a discard), if any. */
  readonly written: Study | null
  readonly present: Study
}): RecoveryStep => {
  if (!state.unsaved) return "delete"
  if (state.loading) return "skip-loading"
  if (state.written === state.present) return "unchanged"
  if (state.written !== null && dropsGeometry(state.written, state.present)) return "blocked-empty"
  return "write"
}

/** Which copies a discard deletes: the ones an earlier launch left, or this session's own. */
export type DiscardWhich = "offered" | "own"

export interface Recovery {
  /** The study changed: write (or delete) the copy after the debounce. */
  readonly schedule: () => void
  /** Do now what the debounce would do later; a host calls it before it exits. */
  readonly flush: () => Promise<void>
  /** The newest copy an earlier launch left for this study folder, newer than its study file. */
  readonly offer: () => Promise<RecoveryOffer | null>
  /** Replace the study with the offered copy, with unsaved changes. */
  readonly restore: (events: SessionEvent[]) => Promise<Outcome<Opened>>
  readonly discard: (which: DiscardWhich) => Promise<void>
  /** The session ends: a pending copy is dropped, one being written finishes, none comes after. */
  readonly stop: () => Promise<void>
}

interface Found {
  readonly id: string
  readonly record: CopyRecord
}

const refused = (message: string, fix: string): LoadpathError =>
  loadpathError("RecoveryRefused", message, fix)

export const createRecovery = (core: Core, config: RecoveryConfig): Recovery => {
  const { files, path } = core.platform
  const copyOf = (id: string) => path.join(config.dir, `${id}${COPY}`)
  const recordOf = (id: string) => path.join(config.dir, `${id}${RECORD}`)
  const own = `${config.clock.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  config.siblings?.add(own)
  let written: Study | null = null
  let cancelTimer: (() => void) | null = null
  let stopped = false
  const stopTimer = () => {
    cancelTimer?.()
    cancelTimer = null
  }
  // One write or delete at a time, in order.
  let queue: Promise<void> = Promise.resolve()

  const remove = (id: string) =>
    Effect.runPromise(
      Effect.forEach([recordOf(id), copyOf(id)], (file) => files.remove(file, { force: true }), {
        discard: true,
      }).pipe(Effect.ignore),
    )

  const write = async (study: Study) => {
    const copy = copyOf(own)
    const text = serializeStudy(forFile(core, study, copy))
    const record = encodeRecord({
      workDir: core.config.workDir,
      file: fileOf(core.file)?.path ?? null,
      savedAt: new Date(config.clock.now()).toISOString(),
    })
    // The record goes last: a copy without one is never offered.
    const copied = await writeText(core, copy, text)
    const recorded = Result.isSuccess(copied)
      ? await writeText(core, recordOf(own), record)
      : copied
    if (Result.isFailure(recorded)) {
      console.warn(`Could not write the recovery copy: ${recorded.failure.message}`)
      return
    }
    written = study
  }

  const settle = async () => {
    const present = core.timeline.present
    const step = decideRecoveryWrite({
      unsaved: present !== savedOf(core.file),
      loading: core.job.state === "busy" && core.job.kind === "open",
      written,
      present,
    })
    switch (step) {
      case "delete":
        if (written === null) return
        written = null
        return remove(own)
      case "skip-loading":
      case "unchanged":
        return
      case "blocked-empty":
        console.warn(
          "Kept the recovery copy: the study lost its part, which is far more often an accident than intended.",
        )
        return
      case "write":
        return write(present)
    }
  }

  const flush = () => {
    stopTimer()
    if (stopped) return queue
    queue = queue.then(settle)
    return queue
  }

  const readRecord = async (id: string): Promise<CopyRecord | null> => {
    const text = await attempt(
      files.readFileString(recordOf(id)).pipe(Effect.orElseSucceed(() => "")),
    )
    return Result.isSuccess(text) ? Option.getOrNull(decodeRecord(text.success)) : null
  }

  /** When the study file was last written, in ms; null if it is not there. */
  const modified = async (file: string): Promise<number | null> => {
    const info = await Effect.runPromise(Effect.option(files.stat(file)))
    return Option.match(info, {
      onNone: () => null,
      onSome: (i) => Option.getOrNull(Option.map(i.mtime, (d) => d.getTime())),
    })
  }

  /** Copies from earlier launches on this study folder, newest first; stale ones are deleted. */
  const earlier = async (): Promise<readonly Found[]> => {
    const names = await Effect.runPromise(
      files.readDirectory(config.dir).pipe(Effect.orElseSucceed((): readonly string[] => [])),
    )
    const found: Found[] = []
    for (const name of names) {
      if (!name.endsWith(RECORD)) continue
      const id = name.slice(0, -RECORD.length)
      if (id === own || config.siblings?.has(id) === true) continue
      const record = await readRecord(id)
      if (record === null || record.workDir !== core.config.workDir) continue
      const fileTime = record.file === null ? null : await modified(record.file)
      if (fileTime !== null && fileTime >= Date.parse(record.savedAt)) {
        // The study file was saved after this copy: the copy holds nothing it lacks.
        await remove(id)
        continue
      }
      found.push({ id, record })
    }
    return found.toSorted((a, b) => Date.parse(b.record.savedAt) - Date.parse(a.record.savedAt))
  }

  return {
    schedule: () => {
      if (stopped) return
      stopTimer()
      cancelTimer = config.clock.after(config.debounceMs, flush)
    },
    flush,
    offer: async () => {
      const [newest] = await earlier()
      return newest === undefined
        ? null
        : { savedAt: newest.record.savedAt, file: newest.record.file }
    },
    restore: async (events) => {
      const [newest] = await earlier()
      if (newest === undefined)
        return Result.fail(
          refused(
            "There are no unsaved changes from an earlier launch to restore.",
            "Nothing to do: the study is as it was saved.",
          ),
        )
      const copy = copyOf(newest.id)
      return startJob(core, {
        kind: "open",
        answers: Schema.is(OpenedSchema),
        key: copy,
        call: { author: RESTORER, events },
        work: async ({ study }): Promise<Outcome<Opened>> => {
          const loaded = await loadStudy(core, copy, newest.record.file, "loadpath")
          if (Result.isFailure(loaded)) return Result.fail(loaded.failure)
          if (dropsGeometry(study, loaded.success.study))
            return Result.fail(
              refused(
                "The unsaved changes have no part, so restoring them would replace the part that is open.",
                "Keep working on this study, or discard the unsaved changes.",
              ),
            )
          const { file } = newest.record
          const opened = installStudy(
            core,
            loaded.success,
            { type: "restored", file: file === null ? null : { path: file, chosenBy: "human" } },
            events,
          )
          await remove(newest.id)
          return Result.succeed(opened)
        },
      })
    },
    discard: async (which) => {
      if (which === "own") {
        stopTimer()
        // The study as it is now was let go: only a later change writes a copy again.
        written = core.timeline.present
        queue = queue.then(() => remove(own))
        return queue
      }
      for (const { id } of await earlier()) await remove(id)
    },
    stop: () => {
      stopped = true
      stopTimer()
      return queue
    },
  }
}
