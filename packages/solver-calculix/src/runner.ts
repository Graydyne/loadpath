import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { formatPoint } from "@loadpath/contracts"
import { type ToolServices, Tools, ToolsLive, runProcess } from "@loadpath/tools"
import { Effect, Result, Semaphore } from "effect"
import {
  datUpTo,
  parseDat,
  parseFrd,
  splitDatSteps,
  type DatResults,
  type FrdFields,
} from "./readers.ts"
import { solverCores } from "./cores.ts"
import { diagnoseLog } from "./log.ts"
import {
  type FrdContact,
  type PrintedContactForce,
  parseContactForces,
  parseContactFrd,
  parseCvgCounts,
  parseSta,
} from "./readers/contact.ts"
import {
  type ContactStep,
  linearSolverFault,
  solverError,
  type SolverError,
  type Vec3,
} from "./types.ts"

const DEFAULT_TIMEOUT_MS = 30 * 60_000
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
  /** Each piece of the log as ccx prints it (a contact solve's increments). */
  readonly onLog?: (chunk: string) => void
  /** The contact pairs and steps to read back; absent for a linear deck. */
  readonly contact?: ContactReading
  /** How the deck's steps are read; absent: one linear step. */
  readonly steps?: StepReading
}

/** Which of a static deck's `*STEP`s hold what (static-step.ts writes them in this order). */
export interface StepReading {
  /** How many `*STEP`s the deck has. */
  readonly count: number
  /** Whether a first step tightens or presses (a part's `twoStep`): its end is read too. */
  readonly first: boolean
  /** The step with the loads, 1-based: its fields are the result. */
  readonly loaded: number
  /** Whether a last step takes the loads off: its fields are the unloaded state. */
  readonly unload: boolean
  /** Whether the deck runs in increments (contact, plasticity, large deformation): read its `.sta`. */
  readonly incremental: boolean
}

/** What a two-step deck printed at its first step's end: nodes and totals, and its contact. */
interface FirstStepPrinted {
  readonly printed: Pick<DatResults, "totals" | "nodeForces" | "nodeDisplacements">
  /** The pairs' CF and CONTACT block at the first step's end; null without contact. */
  readonly contact: Pick<ContactFiles, "forces" | "frd"> | null
}

export interface DeckResult extends FrdFields, DatResults {
  /** The contact readings; null when the deck asked for none. */
  readonly contact: ContactFiles | null
  /** A two-step deck's first step; null for one step. */
  readonly first: FirstStepPrinted | null
  /** Each step's increments from the `.sta`, each to its whole load; null for a linear deck. */
  readonly increments: readonly ContactStep[] | null
  /** The fields at the end of the unload step; null without one. */
  readonly unloaded: FrdFields | null
  /** ccx warnings of a run that otherwise succeeded, one line each. */
  readonly warnings: readonly string[]
  /** Slave nodes (0-based) no tie could connect, from the log. */
  readonly untied: readonly number[]
  readonly logTail: string
  /** ms: writing the deck, the ccx process, reading and parsing the results. */
  readonly timings: { readonly writeMs: number; readonly ccxMs: number; readonly readMs: number }
}

const tail = (log: string): string => log.trimEnd().split("\n").slice(-LOG_TAIL_LINES).join("\n")

/** Map a ccx log to a typed error, or the warnings of a clean run. */
const classifyLog = (
  log: string,
  locate: ((element: number) => Vec3) | undefined,
  contact: boolean,
): SolverError | { readonly warnings: readonly string[]; readonly untied: readonly number[] } => {
  const diagnosis = diagnoseLog(log)
  switch (diagnosis.kind) {
    case "ok":
      return { warnings: diagnosis.warnings, untied: diagnosis.untied }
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
      return linearSolverFault(
        solverError(
          "SolverFailed",
          "The iterative solver did not converge: the model is badly conditioned or not fully held.",
          "Check that every body is supported; then solve with the direct solver (solver: spooles) if memory allows.",
          tail(log),
        ),
      )
    case "incrementsStopped": {
      // The model's doing, not the linear solver's: another solver would stop the same way.
      const said = `CalculiX said "${diagnosis.line.replace(/^\*ERROR:?\s*/, "")}"`
      return contact
        ? solverError(
            "ContactNotConverged",
            `The contact solve stopped before all the load was applied: ${said}.`,
            "Start the bodies touching, hold every body so it cannot slide off, or refine the mesh where they touch.",
            tail(log),
          )
        : solverError(
            "LoadNotReached",
            `The solve stopped before all the load was applied: ${said}.`,
            "The part may collapse plastically, or turn too far, before the full load: lower the load to see how it behaves below that, or stiffen the part where it yields.",
            tail(log),
          )
    }
    case "inputIgnored":
      return solverError(
        "SolverFailed",
        `CalculiX skipped part of the input deck, so it would solve a different model: ${diagnosis.cards.join("; ")}`,
        "This is a bug in the deck writer; report it with the deck in the work directory.",
        tail(log),
      )
    case "error":
      return linearSolverFault(
        solverError(
          "SolverFailed",
          `CalculiX stopped with an error: ${diagnosis.line}`,
          "Check the solver log in `details`; if the model looks valid, report it with the deck.",
          tail(log),
        ),
      )
  }
}

const ccxMissing = (detail: string): SolverError =>
  solverError(
    "ToolMissing",
    detail,
    "Run scripts/setup-tools.sh to install the native tools, or set LOADPATH_CCX.",
  )

/** The ccx the session's Tools name, or ToolMissing. */
const findCcx = Effect.gen(function* () {
  const { ccx } = yield* Tools
  return ccx === null ? yield* Effect.fail(ccxMissing("CalculiX (ccx) was not found.")) : ccx
})

/**
 * Run `ccx -i <job>` in `cwd` with `threads` cores of the process's pool (`solverCores`), waiting
 * until they are free; its log is stdout then stderr. The timeout starts when ccx does.
 */
const exec = (
  ccx: string,
  job: string,
  cwd: string,
  threads: number,
  timeoutMs: number,
  onLog?: (chunk: string) => void,
) =>
  runProcess(
    {
      ...(onLog === undefined ? {} : { onStdout: onLog }),
      command: ccx,
      args: ["-i", job],
      cwd,
      env: {
        OMP_NUM_THREADS: String(threads),
        CCX_NPROC_STIFFNESS: String(threads),
        CCX_NPROC_EQUATION_SOLVER: String(threads),
        CCX_NPROC_RESULTS: String(threads),
      },
    },
    {
      after: timeoutMs,
      onTimeout: (printed) =>
        solverError(
          "SolverTimeout",
          `CalculiX did not finish within ${Math.round(timeoutMs / 1000)} s.`,
          "Use a coarser mesh or raise the timeout.",
          tail(printed.stdout + printed.stderr),
        ),
    },
  ).pipe(
    Effect.map((out) => ({ log: out.stdout + out.stderr, exitCode: out.exitCode })),
    Effect.catchTags({
      ProcessFailed: (e) =>
        Effect.fail(
          linearSolverFault(
            solverError(
              "SolverFailed",
              `CalculiX stopped abruptly (it crashed): ${e.reason}.`,
              "Run the study again; if it repeats, report it with the deck in the work directory.",
              tail(e.stderr),
            ),
          ),
        ),
      ProcessNotStarted: (e) =>
        Effect.fail(ccxMissing(`Could not start CalculiX at ${ccx}: ${e.reason}`)),
      MemoryLimitExceeded: (e) =>
        Effect.fail(
          solverError(
            "OutOfMemory",
            `CalculiX was stopped: ${e.reason}.`,
            "Use a coarser mesh, or close other programs to free memory, then run again.",
            tail(e.printed.stdout + e.printed.stderr),
          ),
        ),
    }),
    solverCores.withCores(threads),
  )

/** A ccx run outside the solve pipeline: it either finished cleanly or failed for `reason`. */
export type CcxRun =
  | { readonly ok: true; readonly log: string }
  | { readonly ok: false; readonly reason: string; readonly log: string }

/**
 * Run `ccx -i <job>` in `dir` with the ccx found on this machine (`resolveTools`), for tools
 * that bring their own decks (benchmarks, reference test suites). Fails on a missing ccx, a
 * timeout, a non-zero exit or a `*ERROR` in the log.
 */
export const runCcx = async (
  dir: string,
  job: string,
  options: { readonly threads: number; readonly timeoutMs?: number },
): Promise<CcxRun> => {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const run = await Effect.runPromise(
    Effect.result(
      Effect.flatMap(findCcx, (ccx) =>
        exec(ccx, job, resolve(dir), solverCores.threadsFor(options.threads), timeoutMs),
      ),
    ).pipe(Effect.provide(ToolsLive)),
  )
  if (Result.isFailure(run))
    return { ok: false, reason: run.failure.message, log: run.failure.details ?? "" }
  const { log, exitCode } = run.success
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

const ONE_LINEAR_STEP: StepReading = {
  count: 1,
  first: false,
  loaded: 1,
  unload: false,
  incremental: false,
}

/** Run a CalculiX deck in `workDir` and parse displacement, stress and printed reaction totals. */
export const solveDeck = (run: DeckRun): Effect.Effect<DeckResult, SolverError, ToolServices> => {
  const steps = run.steps ?? ONE_LINEAR_STEP
  return Effect.map(
    solveJob(run, (files) => {
      const fields = parseFrd(files.frd, run.nodeCount, steps.count === 1 ? "last" : steps.loaded)
      if (typeof fields === "string") return fields
      const unloaded = steps.unload ? parseFrd(files.frd, run.nodeCount, steps.count) : null
      if (typeof unloaded === "string") return unloaded
      // With an unload step, what was printed while loaded: ccx prints again while unloading.
      const loaded = steps.unload ? { ...files, dat: datUpTo(files.dat, steps.loaded) } : files
      const printed = parseDat(loaded.dat, run.elementCount)
      if (typeof printed === "string") return printed
      const contact =
        run.contact === undefined
          ? null
          : readContact(loaded, run.contact, run.nodeCount, steps.unload ? steps.loaded : "last")
      if (typeof contact === "string") return contact
      const increments = steps.incremental ? readIncrements(files.sta, steps.count) : null
      if (typeof increments === "string") return increments
      const first = steps.first ? readFirstStep(files, run) : null
      return typeof first === "string"
        ? first
        : { ...fields, ...printed, contact, first, increments, unloaded }
    }),
    ({ result, ...rest }) => ({ ...result, ...rest }),
  )
}

/** Each step's increments, every one to its whole load (ccx fails a step it cannot finish first). */
const readIncrements = (sta: string, count: number): readonly ContactStep[] | string => {
  const steps = parseSta(sta, count)
  if (typeof steps === "string") return steps
  const short = steps.findIndex((s) => s.reached < 1)
  return short >= 0
    ? `step ${short + 1} of ${count} reached only ${Math.round((steps[short]?.reached ?? 0) * 100)}% of its load`
    : steps
}

/**
 * Where an incremental solve that gave up stopped: the first step the `.sta` shows short of its
 * load, and how far into it the last converged increment got; null when the `.sta` cannot say.
 */
const stoppedAt = (
  sta: string,
  count: number,
): { step: number; steps: number; stepTime: number } | null => {
  const steps = parseSta(sta, count)
  if (typeof steps === "string") return null
  const short = steps.findIndex((s) => s.reached < 1)
  const at = steps[short]
  return at === undefined ? null : { step: short + 1, steps: count, stepTime: at.reached }
}

/** What a contact deck asks the readers for: its pairs' surface names and how many steps it has. */
interface ContactReading {
  readonly pairs: readonly { readonly slave: string; readonly master: string }[]
  readonly steps: number
}

/** A contact run's raw readings, every one present and a number, or why not. */
export interface ContactFiles {
  readonly forces: ReadonlyMap<string, PrintedContactForce>
  readonly frd: FrdContact
  readonly steps: readonly ContactStep[]
  readonly lastCounts: readonly number[]
}

const readContact = (
  files: JobFiles,
  reading: ContactReading,
  nodeCount: number,
  step: number | "last",
): ContactFiles | string => {
  const steps = parseSta(files.sta, reading.steps)
  if (typeof steps === "string") return steps
  const short = steps.findIndex((s) => s.reached < 1)
  if (short >= 0)
    return `contact step ${short + 1} of ${reading.steps} reached only ${Math.round((steps[short]?.reached ?? 0) * 100)}% of its load`
  const forces = parseContactForces(files.dat, reading.pairs)
  if (typeof forces === "string") return forces
  const frd = parseContactFrd(files.frd, nodeCount, step)
  if (typeof frd === "string") return frd
  return { forces, frd, steps, lastCounts: parseCvgCounts(files.cvg) }
}

/**
 * The first step's end of a two-step deck, from the `.dat` blocks printed up to its end and the
 * first CONTACT block; a reason when either is missing, never an empty reading.
 */
const readFirstStep = (files: JobFiles, run: DeckRun): FirstStepPrinted | string => {
  const split = splitDatSteps(files.dat)
  if (split === null) return "the .dat file has nothing printed at the end of the first step"
  const printed = parseDat(split.first, 0)
  if (typeof printed === "string") return printed
  if (run.contact === undefined) return { printed, contact: null }
  const forces = parseContactForces(split.first, run.contact.pairs)
  if (typeof forces === "string") return `at the end of the first step, ${forces}`
  const frd = parseContactFrd(files.frd, run.nodeCount, "first")
  if (typeof frd === "string") return `at the end of the first step, ${frd}`
  return { printed, contact: { forces, frd } }
}

/** A deck whose result files the caller reads itself (an eigenvalue step). */
export type JobRun = Omit<DeckRun, "nodeCount" | "elementCount">

/** What a clean run gives besides the reader's result. */
export interface JobOutput<A> {
  readonly result: A
  /** ccx warnings of a run that otherwise succeeded, one line each. */
  readonly warnings: readonly string[]
  /** Slave nodes (0-based) no tie could connect, from the log. */
  readonly untied: readonly number[]
  readonly logTail: string
  readonly timings: { readonly writeMs: number; readonly ccxMs: number; readonly readMs: number }
}

/** Reads a run's .frd and .dat text into a result, or says why it cannot. */
export type JobReader<A> = (files: JobFiles) => A | string

/** A run's result files; `.sta` and `.cvg` are empty when ccx wrote none (a linear step). */
interface JobFiles {
  readonly frd: string
  readonly dat: string
  readonly sta: string
  readonly cvg: string
}

/**
 * Run a deck in `workDir`, one run at a time per directory, and read its .frd and .dat with
 * `read`; a reason from `read` fails the run as `ResultsUnreadable`.
 */
export const solveJob = <A>(
  run: JobRun,
  read: JobReader<A>,
): Effect.Effect<JobOutput<A>, SolverError, ToolServices> =>
  Effect.suspend(() => lockFor(resolve(run.workDir)).withPermit(runJob(run, read)))

const runJob = <A>(
  run: JobRun,
  read: JobReader<A>,
): Effect.Effect<JobOutput<A>, SolverError, ToolServices> =>
  Effect.gen(function* () {
    const ccx = yield* findCcx
    const job = run.jobName ?? "job"
    const dir = resolve(run.workDir)
    const threads = solverCores.threadsFor(run.threads)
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
    const result = yield* exec(ccx, job, dir, threads, timeoutMs, run.onLog)
    const ccxMs = performance.now() - started
    yield* io("write the solver log", () => writeFile(join(dir, `${job}.log`), result.log))

    const classified = classifyLog(result.log, run.locateElement, run.contact !== undefined)
    if ("_tag" in classified) {
      if (classified.code !== "ContactNotConverged" && classified.code !== "LoadNotReached")
        return yield* Effect.fail(classified)
      // How far the load got: the person reads "stopped at 96% of the load", the server the rest.
      const sta = yield* Effect.promise(() =>
        readFile(join(dir, `${job}.sta`), "utf8").catch(() => ""),
      )
      const stopped = stoppedAt(sta, run.steps?.count ?? 1)
      return yield* Effect.fail(stopped === null ? classified : { ...classified, stopped })
    }
    if (result.exitCode !== 0) {
      return yield* Effect.fail(
        linearSolverFault(
          solverError(
            "SolverFailed",
            `CalculiX exited with code ${String(result.exitCode)}.`,
            "Check the solver log in `details`.",
            tail(result.log),
          ),
        ),
      )
    }

    const unreadable = (why: string) =>
      linearSolverFault(
        solverError(
          "ResultsUnreadable",
          `CalculiX finished but its results could not be read: ${why}.`,
          "Run the study again; if it repeats, report it with the deck in the work directory.",
          tail(result.log),
        ),
      )
    const readStart = performance.now()
    const frd = yield* Effect.mapError(
      io("read the .frd file", () => readFile(join(dir, `${job}.frd`), "utf8")),
      () => unreadable("no .frd file was written"),
    )
    const dat = yield* Effect.mapError(
      io("read the .dat file", () => readFile(join(dir, `${job}.dat`), "utf8")),
      () => unreadable("no .dat file was written"),
    )
    const optional = (ext: string) =>
      Effect.promise(() => readFile(join(dir, `${job}.${ext}`), "utf8").catch(() => ""))
    const sta = yield* optional("sta")
    const cvg = yield* optional("cvg")
    const parsed = read({ frd, dat, sta, cvg })
    if (typeof parsed === "string") return yield* Effect.fail(unreadable(parsed))
    return {
      result: parsed,
      warnings: classified.warnings,
      untied: classified.untied,
      logTail: tail(result.log),
      timings: { writeMs, ccxMs, readMs: performance.now() - readStart },
    }
  })
