import { spawn, type ChildProcess } from "node:child_process"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { availableParallelism } from "node:os"
import { join, resolve } from "node:path"
import { formatPoint } from "@loadpath/contracts"
import { Effect, Result, Semaphore } from "effect"
import { parseDat, parseFrd, type DatResults, type FrdFields } from "./readers.ts"
import { resolveCcx } from "./tools.ts"
import { diagnoseLog } from "./log.ts"
import { solverError, type SolverError, type Vec3 } from "./types.ts"

const DEFAULT_TIMEOUT_MS = 30 * 60_000
const MAX_DEFAULT_THREADS = 8
const LOG_TAIL_LINES = 40

export interface DeckRun {
  /** Complete CalculiX input deck. */
  readonly deck: string
  readonly workDir: string
  /** Node and element ids in the deck must be 1..nodeCount and 1..elementCount. */
  readonly nodeCount: number
  readonly elementCount: number
  readonly jobName?: string
  readonly threads?: number
  readonly timeoutMs?: number
  /** Where an element (0-based) is, to say where a mesh problem ccx reports lies. */
  readonly locateElement?: (element: number) => Vec3
}

export interface DeckResult extends FrdFields, DatResults {
  /** ccx warnings of a run that otherwise succeeded, one line each. */
  readonly warnings: readonly string[]
  readonly logTail: string
  /** ms: writing the deck, the ccx process, reading and parsing the results. */
  readonly timings: { readonly writeMs: number; readonly ccxMs: number; readonly readMs: number }
}

const tail = (log: string): string => log.trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n")

/** Map a ccx log to a typed error, or the warnings of a clean run. */
const classifyLog = (
  log: string,
  locate: ((element: number) => Vec3) | undefined,
): SolverError | { readonly warnings: readonly string[] } => {
  const diagnosis = diagnoseLog(log)
  switch (diagnosis.kind) {
    case "ok":
      return { warnings: diagnosis.warnings }
    case "singular":
      return solverError(
        "RigidBodyMotion",
        "The stiffness matrix is singular: part of the model can move without resistance.",
        "Add supports so every body is held in all three directions and cannot rotate (for example a fixed face, or a pinned hole plus a second support).",
        tail(log),
      )
    case "invertedElements": {
      const [first] = diagnosis.elements
      const where =
        first === undefined
          ? ""
          : `, element ${first + 1}${locate === undefined ? "" : ` near ${formatPoint(locate(first))}`}`
      const count = diagnosis.elements.length
      return solverError(
        "SolverFailed",
        `The mesh has ${count > 1 ? `${count} inverted elements` : "an inverted element"} (nonpositive Jacobian${where}), so CalculiX cannot compute stiffness there.`,
        "Re-mesh with a smaller mesh size near that point (or overall); if it repeats, repair the CAD there (sliver faces, very short edges).",
        tail(log),
      )
    }
    case "notConverged":
      return solverError(
        "SolverFailed",
        "The iterative solver did not converge: the model is badly conditioned or not fully held.",
        "Check that every body is supported; then solve with the direct solver (solver: spooles) if memory allows.",
        tail(log),
      )
    case "inputIgnored":
      return solverError(
        "SolverFailed",
        `CalculiX skipped part of the input deck, so it would solve a different model: ${diagnosis.cards.join("; ")}`,
        "This is a bug in the deck writer; report it with the deck in the work directory.",
        tail(log),
      )
    case "error":
      return solverError(
        "SolverFailed",
        `CalculiX stopped with an error: ${diagnosis.line}`,
        "Check the solver log in `details`; if the model looks valid, report it with the deck.",
        tail(log),
      )
  }
}

interface Exec {
  readonly log: string
  readonly exitCode: number | null
  readonly timedOut: boolean
}

/** Children still running, killed when Node exits (normally or on an uncaught error) so none is orphaned. A server that handles SIGTERM should call process.exit() to trigger this. */
const running = new Set<ChildProcess>()
process.on("exit", () => {
  for (const child of running) child.kill("SIGKILL")
})

const exec = (ccx: string, args: string[], cwd: string, threads: number, timeoutMs: number) =>
  Effect.callback<Exec, SolverError>((resume, signal) => {
    const threadVars = {
      OMP_NUM_THREADS: String(threads),
      CCX_NPROC_STIFFNESS: String(threads),
      CCX_NPROC_EQUATION_SOLVER: String(threads),
      CCX_NPROC_RESULTS: String(threads),
    }
    const child = spawn(ccx, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...threadVars },
    })
    let log = ""
    running.add(child)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill("SIGKILL")
    }, timeoutMs)
    const onAbort = () => child.kill("SIGKILL")
    signal.addEventListener("abort", onAbort, { once: true })
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (log += chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (log += chunk))
    child.on("error", (error) => {
      running.delete(child)
      clearTimeout(timer)
      resume(
        Effect.fail(
          solverError(
            "ToolMissing",
            `Could not start CalculiX at ${ccx}: ${error.message}`,
            "Run scripts/setup-tools.sh to install the native tools, or set LOADPATH_CCX.",
          ),
        ),
      )
    })
    child.on("close", (exitCode) => {
      running.delete(child)
      clearTimeout(timer)
      signal.removeEventListener("abort", onAbort)
      resume(Effect.succeed({ log, exitCode, timedOut }))
    })
  })

/** A ccx run outside the solve pipeline: it either finished cleanly or failed for `reason`. */
export type CcxRun =
  | { readonly ok: true; readonly log: string }
  | { readonly ok: false; readonly reason: string; readonly log: string }

/**
 * Run `ccx -i <job>` in `dir` with the ccx the product resolves (`resolveCcx`), for tools that
 * bring their own decks (benchmarks, reference test suites). Fails on a missing ccx, a timeout, a
 * non-zero exit or a `*ERROR` in the log.
 */
export const runCcx = async (
  dir: string,
  job: string,
  options: { readonly threads: number; readonly timeoutMs?: number },
): Promise<CcxRun> => {
  const ccx = resolveCcx()
  if (ccx === undefined) return { ok: false, reason: "CalculiX (ccx) was not found.", log: "" }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const run = await Effect.runPromise(
    Effect.result(exec(ccx, ["-i", job], resolve(dir), options.threads, timeoutMs)),
  )
  if (Result.isFailure(run)) return { ok: false, reason: run.failure.message, log: "" }
  const { log, exitCode, timedOut } = run.success
  if (timedOut) return { ok: false, reason: `ccx did not finish within ${timeoutMs} ms`, log }
  if (exitCode !== 0 || log.includes("*ERROR"))
    return { ok: false, reason: `ccx exited ${String(exitCode)}: ${tail(log)}`, log }
  return { ok: true, log }
}

const io = <A>(what: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      solverError(
        "SolverFailed",
        `Could not ${what}: ${String(error)}`,
        "Check that the work directory exists and is writable.",
      ),
  })

/**
 * One run at a time per work directory: ccx deletes and rewrites job.* there, so two runs sharing
 * it would read each other's results or fail on a file the other holds.
 */
const directoryLocks = new Map<string, Semaphore.Semaphore>()
const lockFor = (dir: string): Semaphore.Semaphore => {
  const existing = directoryLocks.get(dir)
  if (existing !== undefined) return existing
  const lock = Semaphore.makeUnsafe(1)
  directoryLocks.set(dir, lock)
  return lock
}

/** Run a CalculiX deck in `workDir` and parse displacement, stress and printed reaction totals. */
export const solveDeck = (run: DeckRun): Effect.Effect<DeckResult, SolverError> =>
  Effect.suspend(() => lockFor(resolve(run.workDir)).withPermit(runDeck(run)))

const runDeck = (run: DeckRun): Effect.Effect<DeckResult, SolverError> =>
  Effect.gen(function* () {
    const ccx = resolveCcx()
    if (ccx === undefined) {
      return yield* Effect.fail(
        solverError(
          "ToolMissing",
          "CalculiX (ccx) was not found.",
          "Run scripts/setup-tools.sh to install the native tools, or set LOADPATH_CCX.",
        ),
      )
    }
    const job = run.jobName ?? "job"
    const dir = resolve(run.workDir)
    const threads = run.threads ?? Math.min(MAX_DEFAULT_THREADS, availableParallelism())
    const timeoutMs = run.timeoutMs ?? DEFAULT_TIMEOUT_MS
    yield* io("create the work directory", () => mkdir(dir, { recursive: true }))
    yield* io("remove old results", async () => {
      await Promise.all(
        ["frd", "dat", "sta", "cvg"].map((ext) => rm(join(dir, `${job}.${ext}`), { force: true })),
      )
    })
    const writeStart = performance.now()
    yield* io("write the deck", () => writeFile(join(dir, `${job}.inp`), run.deck))
    const writeMs = performance.now() - writeStart

    const started = performance.now()
    const result = yield* exec(ccx, ["-i", job], dir, threads, timeoutMs)
    const ccxMs = performance.now() - started
    yield* io("write the solver log", () => writeFile(join(dir, `${job}.log`), result.log))

    if (result.timedOut) {
      return yield* Effect.fail(
        solverError(
          "SolverTimeout",
          `CalculiX did not finish within ${Math.round(timeoutMs / 1000)} s.`,
          "Use a coarser mesh or raise the timeout.",
          tail(result.log),
        ),
      )
    }
    const classified = classifyLog(result.log, run.locateElement)
    if ("_tag" in classified) return yield* Effect.fail(classified)
    if (result.exitCode !== 0) {
      return yield* Effect.fail(
        solverError(
          "SolverFailed",
          `CalculiX exited with code ${String(result.exitCode)}.`,
          "Check the solver log in `details`.",
          tail(result.log),
        ),
      )
    }

    const unreadable = (why: string) =>
      solverError(
        "ResultsUnreadable",
        `CalculiX finished but its results could not be read: ${why}.`,
        "Run the study again; if it repeats, report it with the deck in the work directory.",
        tail(result.log),
      )
    const readStart = performance.now()
    const frdText = yield* Effect.mapError(
      io("read the .frd file", () => readFile(join(dir, `${job}.frd`), "utf8")),
      () => unreadable("no .frd file was written"),
    )
    const datText = yield* Effect.mapError(
      io("read the .dat file", () => readFile(join(dir, `${job}.dat`), "utf8")),
      () => unreadable("no .dat file was written"),
    )
    const fields = parseFrd(frdText, run.nodeCount)
    if (typeof fields === "string") return yield* Effect.fail(unreadable(fields))
    const dat = parseDat(datText, run.elementCount)
    if (typeof dat === "string") return yield* Effect.fail(unreadable(dat))
    const readMs = performance.now() - readStart
    return {
      ...fields,
      ...dat,
      warnings: classified.warnings,
      logTail: tail(result.log),
      timings: { writeMs, ccxMs, readMs },
    }
  })
