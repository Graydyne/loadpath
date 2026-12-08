import { join } from "node:path"
import type { CommandResult, RunAnswered, StaticSummary } from "@loadpath/contracts"
import type { RecoveryClock } from "@loadpath/session-core"
import { type TempPrefix } from "@loadpath/temp"
import { tempDir as testTempDir, whenDone } from "@loadpath/temp/testing"
import {
  type Closable,
  type Session,
  type SessionOptions,
  type Workspace,
  createSession,
  createWorkspace,
} from "../src/index.ts"

export const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
export const example = (name: string) => join(EXAMPLES, `${name}.step`)

export const maya = { kind: "human", name: "Maya" } as const
export const claude = { kind: "agent", name: "Claude" } as const

/** A temp folder removed when the test (or file) is done. */
export const tempDir = (prefix: TempPrefix = "loadpath-server-test-") => testTempDir(prefix)

/** A session closed (its scratch folder removed) when the test (or file) is done. */
export const testSession = (options: SessionOptions): Closable<Session> => {
  const session = createSession(options)
  whenDone(session.close)
  return session
}

/** Study tabs closed (their scratch folder removed) when the test (or file) is done. */
export const testWorkspace = (options: SessionOptions): Closable<Workspace> => {
  const workspace = createWorkspace(options)
  whenDone(workspace.close)
  return workspace
}

/**
 * A session whose study folder is a fresh temp dir. Examples are referenced by absolute path, so
 * their folder is allowed, as a host allows the user's folders.
 */
export const newSession = (options: { sweepLimit?: number; workDir?: string } = {}): Session =>
  testSession({ workDir: tempDir(), ...options })

/** Execute and require success; the failure message is the test failure. */
export const ok = async (session: Session, command: unknown, author: unknown = maya) => {
  const result = await session.execute(command, author)
  if (!result.ok)
    throw new Error(
      `${JSON.stringify(command)} failed: ${result.error.code}: ${result.error.message}`,
    )
  return result
}

/** Run the study and require success: its summary (study.run answers a RunAnswered). */
export const solve = async (session: Session, author: unknown = maya): Promise<StaticSummary> =>
  ((await ok(session, { cmd: "study.run" }, author)).value as RunAnswered).summary as StaticSummary

export const fail = async (session: Session, command: unknown, author: unknown = maya) => {
  const result: CommandResult = await session.execute(command, author)
  if (result.ok) throw new Error(`${JSON.stringify(command)} unexpectedly succeeded`)
  return result.error
}

/** A raw face id ("f12") in prose: verdicts and region names must use words instead. */
/** A raw face or edge id in prose ("f12", "e14"): summaries must use place words instead. */
export const FACE_ID = /\b[fe]\d+\b/

/** Every sentence of a summary a person reads: verdict, check messages, regions, advice. */
export const textsOf = (summary: StaticSummary): string[] => [
  summary.verdict.headline,
  summary.verdict.detail,
  ...summary.verdict.notes,
  ...summary.quality.checks.map((c) => c.message),
  summary.peaks.governing?.region ?? "",
  summary.peaks.displacement.region,
  ...summary.singularities.flatMap((s) => [s.region, s.why, s.advice]),
]

/** A report's visible text: tags removed and whitespace collapsed, so styled words still match. */
export const reportText = (html: string): string =>
  html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ")

/** A clock that moves only when the test says, running what falls due and awaiting it. */
export const manualClock = (start: number) => {
  let time = start
  let timers: { at: number; fire: () => unknown }[] = []
  const clock: RecoveryClock = {
    now: () => time,
    after: (ms, fire) => {
      const timer = { at: time + ms, fire }
      timers.push(timer)
      return () => {
        timers = timers.filter((t) => t !== timer)
      }
    },
  }
  return {
    clock,
    set: (to: number) => {
      time = to
    },
    advance: async (ms: number) => {
      time += ms
      const due = timers.filter((t) => t.at <= time)
      timers = timers.filter((t) => t.at > time)
      for (const t of due) await t.fire()
    },
  }
}
