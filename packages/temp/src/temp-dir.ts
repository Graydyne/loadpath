import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, join, relative } from "node:path"
import { Effect, type Scope } from "effect"

/*
 * The one place that makes temp folders (test/no-raw-mkdtemp.test.ts bans mkdtemp anywhere else).
 * Every folder made here belongs to a scope and is removed when the scope closes, however the work
 * in it ended: thousands of folders left behind by sessions and tests once filled the disk.
 */

/** Every Loadpath temp folder's name starts so, so a sweep or a leak check can find them all. */
export type TempPrefix = `loadpath-${string}-`

/** The file in an owned folder that holds the pid of the process it belongs to (sweep.ts). */
export const OWNER_FILE = ".loadpath-owner"

/** The file in a test run's temp folder that says which test made each folder (testing.ts). */
export const MADE_BY_LOG = "made-by.log"

/** A fresh folder in the OS temp folder, which nothing removes: only for the scoped forms. */
export const makeTempDir = (prefix: TempPrefix): string => mkdtempSync(join(tmpdir(), prefix))

/** Remove a folder and everything in it; one already gone is fine. */
export const removeDir = (dir: string): Promise<void> =>
  rm(dir, { recursive: true, force: true, maxRetries: 3 })

/** A fresh temp folder, removed with everything in it when the scope closes. */
export const tempDirScoped = (prefix: TempPrefix): Effect.Effect<string, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => makeTempDir(prefix)),
    (dir) => Effect.promise(() => removeDir(dir).catch(() => undefined)),
  )

/** Set by the test run (test/isolate-user-folders.ts) to its own temp folder. */
const TEST_FOLDERS = "LOADPATH_TEST_FOLDERS"

/**
 * Who made `dir`, for a test run's leak report: the test file line that led here, or else this
 * process's command line (a CLI or server a test started).
 */
const makerOf = (): string => {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = 200
  const stack = new Error("made by").stack ?? ""
  Error.stackTraceLimit = limit
  const frame = /\(?((?:file:\/\/)?\/[^\s()]*\.test\.tsx?:\d+):\d+\)?/.exec(stack)?.[1]
  return frame === undefined
    ? `pid ${process.pid}: ${process.argv.slice(1).join(" ")}`
    : relative(process.cwd(), frame.replace(/^file:\/\//, ""))
}

/** In a test run's temp folder, note who made `dir` in MADE_BY_LOG; elsewhere nothing. */
const noteMaker = (dir: string): void => {
  const root = dirname(dir)
  if (process.env[TEST_FOLDERS] !== root) return
  appendFileSync(join(root, MADE_BY_LOG), `${basename(dir)}\t${makerOf()}\n`)
}

/**
 * A temp folder that also names this process as its owner, for folders a long-lived process keeps
 * (a session's scratch). If the process dies before its scope closes, the next start's
 * `sweepAbandoned` removes the folder; while the process lives, nothing does.
 */
export const ownedTempDirScoped = (prefix: TempPrefix): Effect.Effect<string, never, Scope.Scope> =>
  tempDirScoped(prefix).pipe(
    Effect.tap((dir) =>
      Effect.sync(() => {
        writeFileSync(join(dir, OWNER_FILE), `${process.pid}\n`)
        noteMaker(dir)
      }),
    ),
  )

/** Run `use` with a fresh temp folder, removed once it returns or throws (for synchronous code). */
export const withTempDirSync = <A>(prefix: TempPrefix, use: (dir: string) => A): A =>
  // oxlint-disable-next-line no-restricted-properties -- every step is Effect.sync
  Effect.runSync(
    Effect.scoped(
      Effect.acquireRelease(
        Effect.sync(() => makeTempDir(prefix)),
        (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })),
      ).pipe(Effect.flatMap((dir) => Effect.sync(() => use(dir)))),
    ),
  )

/** Run `use` with a fresh temp folder, removed once it settles, whether it resolved or threw. */
export const withTempDir = <A>(prefix: TempPrefix, use: (dir: string) => Promise<A>): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      tempDirScoped(prefix).pipe(Effect.flatMap((dir) => Effect.promise(() => use(dir)))),
    ),
  )
