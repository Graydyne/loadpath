import { join } from "node:path"
import {
  type Author,
  type CommandInput,
  type CommandName,
  type CommandOutput,
  type CommandResult,
  type PointProbe,
  type ProbeResult,
  type Problem,
  ProblemSchema,
  type RegionProbe,
  type ResultSummary,
  type Send,
  type StaticSummary,
  type RpcMethod,
  type Vec3,
  type RpcResult,
  commandClient,
  decodeCommandValue,
  decodeRpcResult,
  isRecord,
  outcomeOf,
} from "@loadpath/contracts"
import type { RecoveryClock } from "@loadpath/session-core"
import { type TempPrefix } from "@loadpath/temp"
import { tempDir as testTempDir, whenDone } from "@loadpath/temp/testing"
import { Effect, Exit, FileSystem, Option, Result, Schema, Scope, Stream } from "effect"
import {
  type Closable,
  type Session,
  type SessionOptions,
  type Workspace,
  createSession,
  createWorkspace,
  sessionScoped,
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

/** A file watch that installs and then reports nothing, as when the system's watch misses a change. */
const deafWatch: FileSystem.WatchBackend["Service"] = {
  register: (_path, _info, options) =>
    Option.some(Stream.never.pipe(Stream.onStart(Effect.sync(() => options?.onReady?.())))),
}

/** A session whose part-file watch never reports a change, closed when the test is done. */
export const deafWatchSession = async (options: SessionOptions): Promise<Session> => {
  const scope = Scope.makeUnsafe()
  whenDone(() => Effect.runPromise(Scope.close(scope, Exit.void)))
  return Effect.runPromise(
    sessionScoped(options).pipe(
      Effect.provideService(FileSystem.WatchBackend, deafWatch),
      Scope.provide(scope),
    ),
  )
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

/** Run a command and require success: its value, typed and decoded by the command's schema. */
export const answer = async <K extends CommandName>(
  to: Pick<Session, "execute">,
  command: CommandInput<K>,
  author: Author = maya,
): Promise<CommandOutput<K>> => {
  const send: Send = async (c, a) => outcomeOf(await to.execute(c, a))
  const result = await commandClient(send, author).run(command)
  if (Result.isFailure(result))
    throw new Error(
      `${JSON.stringify(command)} failed: ${result.failure._tag}: ${result.failure.message}`,
    )
  return result.success
}

/**
 * The value of a command `cmd` sent as a loose object (a hand-edited file, a test's own JSON),
 * decoded by that command's schema.
 */
export const valueOf = <K extends CommandName>(
  cmd: K,
  result: { readonly value: unknown },
): CommandOutput<K> => Result.getOrThrow(decodeCommandValue(cmd, result.value))

type Analysis = ResultSummary["analysis"]

/** A summary that must be of an `analysis` study. */
export const summaryOf = <A extends Analysis>(
  analysis: A,
  summary: ResultSummary,
): Extract<ResultSummary, { readonly analysis: A }> => {
  const isOf = (s: ResultSummary): s is Extract<ResultSummary, { readonly analysis: A }> =>
    s.analysis === analysis
  if (!isOf(summary)) throw new Error(`a ${summary.analysis} summary, not ${analysis}`)
  return summary
}

/** A summary that must be of a static study, as the tests' studies are unless they say. */
export const staticOf = (summary: ResultSummary): StaticSummary => summaryOf("static", summary)

/** The result of a JSON-RPC reply to `method`, decoded by that method's schema. */
export const rpcResult = <M extends RpcMethod>(method: M, reply: unknown): RpcResult<M> => {
  if (!isRecord(reply) || !("result" in reply))
    throw new Error(`${method} answered no result: ${JSON.stringify(reply)}`)
  return Result.getOrThrow(decodeRpcResult(method, reply["result"]))
}

/** A probe that must be of a point. */
export const pointOf = (probe: ProbeResult): PointProbe => {
  if ("faces" in probe || !("vonMises" in probe)) throw new Error("a region probe, not a point")
  return probe
}

/** A probe that must be of a region. */
export const regionOf = (probe: ProbeResult): RegionProbe => {
  if (!("faces" in probe) || !("vonMises" in probe)) throw new Error("a point probe, not a region")
  return probe
}

/** Run the study and require success: its summary. */
export const solve = async (session: Session, author: Author = maya): Promise<StaticSummary> =>
  staticOf((await answer(session, { cmd: "study.run" }, author)).summary)

const ProblemsDetails = Schema.Struct({ problems: Schema.Array(ProblemSchema) })

/** The problems a refusal (CheckFailed, a refused run) carries in its details. */
export const problemsIn = (error: { readonly details?: unknown }): readonly Problem[] =>
  Schema.decodeUnknownSync(ProblemsDetails)(error.details).problems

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

/**
 * Every "refine the mesh here" a summary offers at a place it classed as singular: a singular
 * peak's stress has no finite value, so refining there can never settle it. Each entry says what
 * offered it. `radius` (mm) is how far from a singularity's spot a refinement still counts as at it.
 */
export const refinesAtSingularities = (summary: StaticSummary, radius: number): string[] => {
  const singular = summary.singularities
  const near = (p: Vec3) =>
    singular.some((s) => Math.hypot(p[0] - s.at[0], p[1] - s.at[1], p[2] - s.at[2]) <= radius)
  return [
    ...singular.flatMap((s) => [
      ...(s.fix?.cmd === "mesh.refine" ? [`the fix of ${s.region}`] : []),
      ...(/refin/i.test(s.advice) ? [`the advice for ${s.region}: ${s.advice}`] : []),
    ]),
    ...summary.quality.checks.flatMap((c) => [
      ...(c.fix?.cmd === "mesh.refine" && "around" in c.fix && near(c.fix.around.center)
        ? [`the ${c.id} check's fix`]
        : []),
      ...singular
        .filter((s) => c.message.includes(`Refine the mesh at ${s.region}`))
        .map((s) => `the ${c.id} check's message, at ${s.region}`),
    ]),
  ]
}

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
