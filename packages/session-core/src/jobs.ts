import {
  type Author,
  type Cancelled,
  type JobKind,
  type JobOutcome,
  type LoadpathError,
  type Progress,
  type SessionEvent,
  loadpathError,
  percentOf,
  readsDuringJobText,
  authorName,
} from "@loadpath/contracts"
import type { Study } from "@loadpath/study"
import { Cause, Deferred, Effect, Exit, Fiber, Result } from "effect"
import {
  type Call,
  type Core,
  IDLE,
  type JobState,
  type Outcome,
  type Running,
  failedRun,
} from "./state.ts"

/*
 * The session's one long job (import, open, run, sweep) is a forked fiber held in `core.job`.
 * Whoever started it, and whoever attaches later (an identical request, or results.summary during
 * a run), awaits its Deferred; study.cancel interrupts the fiber. Progress goes out as run.progress
 * events, and the job's progress lives only in `core.job`, read through the snapshot. Its end goes
 * out as job.ended, from `setJob`, the one writer of `core.job`.
 */

/** The job a change is for, by the Deferred its callers await. */
type JobDone = Running["done"]

/** How `core.job` changes; `setJob` is the only place it is written. */
type JobChange =
  | { readonly type: "started"; readonly job: Running }
  | { readonly type: "progress"; readonly done: JobDone; readonly progress: Progress }
  | { readonly type: "cancelling"; readonly done: JobDone; readonly by: Author }
  | {
      readonly type: "ended"
      readonly done: JobDone
      readonly author: Author
      readonly outcome: JobOutcome
      readonly events: SessionEvent[]
    }

/**
 * The one writer of `core.job`. A change for a job that is no longer the current one is dropped,
 * and the end of a job always says so (job.ended), after the job's own events and before its
 * reply.
 */
const setJob = (core: Core, change: JobChange): void => {
  const current: JobState = core.job
  if (change.type === "started") core.job = change.job
  else if (current.state !== "busy" || current.done !== change.done) return
  else if (change.type === "progress") core.job = { ...current, progress: change.progress }
  else if (change.type === "cancelling") core.job = { ...current, cancelledBy: change.by }
  else core.job = IDLE
  core.changed()
  if (change.type === "ended" && current.state === "busy")
    core.emit(
      { type: "job.ended", author: change.author, kind: current.kind, outcome: change.outcome },
      change.events,
    )
}

/** Jobs study.cancel can stop: the ones that mesh and solve. */
const CANCELLABLE: Readonly<Record<JobKind, boolean>> = {
  run: true,
  sweep: true,
  converge: true,
  mesh: true,
  import: false,
  open: false,
  report: false,
}

/** What study.cancel says it stopped, for each job it can stop. */
const CANCELS: Readonly<Record<JobKind, Cancelled["cancelled"]>> = {
  run: "run",
  sweep: "sweep",
  converge: "converge",
  mesh: "run",
  import: "run",
  open: "run",
  report: "run",
}

/** How a client that did not start the job learns it has ended; one sentence per kind. */
const HOW_TO_WAIT: Readonly<Record<JobKind, string>> = {
  run: "wait for the job.ended event, or send results.summary, which waits for the run and then answers with its result",
  sweep:
    "wait for the job.ended event, or send the same study.sweep again, which waits for it and answers with its table",
  converge:
    "wait for the job.ended event, then send results.summary, which answers with the run and its mesh study",
  mesh: "wait for the job.ended event, then send mesh.generate again, which answers with the mesh it made",
  import: "wait for the job.ended event",
  open: "wait for the job.ended event",
  report: "wait for the job.ended event",
}

export const busyError = (job: Running): LoadpathError =>
  loadpathError(
    "Busy",
    `A ${job.kind} is in progress${job.progress === null ? "" : ` (${job.progress.stage}, ${percentOf(job.progress)}%)`}, so the study cannot change now.`,
    `To know when it has finished, ${HOW_TO_WAIT[job.kind]}; then send the command again. Commands that do not change the study (${readsDuringJobText()}) still answer meanwhile.`,
  )

const runCancelled = (kind: JobKind, by: Author | null): LoadpathError =>
  loadpathError(
    "RunCancelled",
    `The ${kind} was cancelled${by === null ? "" : ` by ${authorName(by)}`}; the study and its last results are as they were.`,
    "Do not run it again on your own: ask the user whether to run it again.",
  )

const nothingToCancel = (job: JobKind | null): LoadpathError =>
  loadpathError(
    "NothingToCancel",
    job === null
      ? "No run or sweep is in progress, so there is nothing to cancel."
      : `The ${job} in progress cannot be cancelled; only a run or a sweep can.`,
    "Nothing to do: the study is not solving. Tell the user if they expected a run.",
  )

/** What a job's work gets: a signal aborted on cancel, scratch folders, and progress reporting. */
export interface JobScope {
  /** The study as the job started: the job holds every change off, so it stays the present one. */
  readonly study: Study
  readonly signal: AbortSignal
  /** A scratch folder, removed again if the job is cancelled. */
  readonly dir: () => Promise<string>
  /** Report progress, made by `progressOf` (contracts). */
  readonly progress: (progress: Progress) => void
}

export interface JobRequest<A> {
  readonly kind: JobKind
  /** An identical request (same kind and key) while this job runs attaches to it. */
  readonly key: string
  /** Who started it, named on its run events, and where those events go (progress, cancel). */
  readonly call: Call
  /** Whether a value is this request's answer: what a request attaching to the job checks. */
  readonly answers: (value: unknown) => value is A
  readonly work: (scope: JobScope) => Promise<Outcome<A>>
}

/** Wait for the job in progress and answer with its outcome. */
export const awaitJob = (job: Running): Promise<Outcome> =>
  Effect.runPromise(Deferred.await(job.done))

/** The scratch folders of each kind's newest job that ended: kept for a look, until the next. */
const keptDirs = new WeakMap<Core, Map<JobKind, readonly string[]>>()

/** Remove the folders `paths` with everything in them; one already gone is fine. */
const removeDirs = (core: Core, paths: readonly string[]): Promise<void> =>
  Effect.runPromise(
    Effect.forEach(
      paths,
      (dir) => core.platform.files.remove(dir, { recursive: true, force: true }),
      { concurrency: "unbounded", discard: true },
    ).pipe(Effect.ignore),
  )

/**
 * A job of `kind` ended (not cancelled): its folders are kept, and the previous one's go. A long
 * session keeps one run's mesh, deck and solver output, not every run's: the results are read
 * into memory as the job ends.
 */
const keepNewest = async (core: Core, kind: JobKind, dirs: readonly string[]): Promise<void> => {
  const kept = keptDirs.get(core) ?? new Map<JobKind, readonly string[]>()
  keptDirs.set(core, kept)
  const older = kept.get(kind) ?? []
  kept.set(kind, [...dirs])
  await removeDirs(core, older)
}

/**
 * Run `work` as the session's job, or attach to the running job when the request is identical;
 * any other request while a job runs is Busy.
 */
export const startJob = <A>(core: Core, request: JobRequest<A>): Promise<Outcome<A>> => {
  const current = core.job
  if (current.state === "busy") {
    if (current.kind === request.kind && current.key === request.key)
      return awaitJob(current).then((outcome) => answerOf(request, outcome))
    return Promise.resolve(Result.fail(busyError(current)))
  }
  const { kind } = request
  const { author, events } = request.call
  const done = Deferred.makeUnsafe<Outcome>()
  /** The same outcome as `done`, typed as this request's answer. */
  const answer = Deferred.makeUnsafe<Outcome<A>>()
  const controller = new AbortController()
  const dirs: string[] = []
  const isThisJob = (job: typeof core.job): job is Running =>
    job.state === "busy" && job.done === done

  const scope: JobScope = {
    study: core.timeline.present,
    signal: controller.signal,
    dir: async () => {
      const dir = await core.scratch(kind)
      dirs.push(dir)
      return dir
    },
    progress: (progress) => {
      if (!isThisJob(core.job)) return
      setJob(core, { type: "progress", done, progress })
      core.emit({ type: "run.progress", author, progress }, events)
    },
  }

  /** What the work answered, when it finished although the fiber was interrupted. */
  const settled: { outcome: Outcome<A> | null } = { outcome: null }

  // The work is a Promise; interrupting the fiber aborts its signal (the mesher and solver kill
  // their processes) and waits for it to settle, so nothing outlives the cancel.
  const work = Effect.suspend(() => {
    const running = request.work(scope)
    return Effect.promise(() => running).pipe(
      Effect.onInterrupt(() =>
        Effect.promise(async () => {
          controller.abort()
          await running.then(
            (outcome) => void (settled.outcome = outcome),
            () => undefined,
          )
        }),
      ),
    )
  })

  /** After a cancel: remove the job's scratch, keep the last results (stale), say who stopped it. */
  const cancelled = async (by: Author | null): Promise<Outcome<A>> => {
    await removeDirs(core, dirs)
    const error = runCancelled(kind, by)
    if (kind === "run") core.results = failedRun(core.results, error)
    if (by !== null && (kind === "run" || kind === "sweep"))
      core.emit({ type: "run.cancelled", author, kind, by }, events)
    return Result.fail(error)
  }

  const job = work.pipe(
    Effect.onExit((exit) =>
      Effect.promise(async () => {
        const by = isThisJob(core.job) ? core.job.cancelledBy : null
        const interrupted = Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)
        // The work had already finished (its results published) when the interrupt reached it:
        // that is how the job ended, not a cancel.
        const first = interrupted ? finishedFirstOutcome(settled.outcome) : null
        const ended: Exit.Exit<Outcome<A>> =
          first !== null
            ? Exit.succeed(first)
            : interrupted
              ? Exit.succeed(await cancelled(by))
              : exit
        if (first !== null || !interrupted) await keepNewest(core, kind, dirs)
        setJob(core, {
          type: "ended",
          done,
          author,
          outcome:
            first !== null
              ? outcomeOf(Exit.succeed(first))
              : interrupted
                ? "cancelled"
                : outcomeOf(exit),
          events,
        })
        Deferred.doneUnsafe(answer, ended)
        Deferred.doneUnsafe(done, ended)
      }),
    ),
  )

  Effect.runFork(job, {
    onFiberStart: (fiber) =>
      setJob(core, {
        type: "started",
        job: {
          state: "busy",
          kind,
          key: request.key,
          progress: null,
          startedAt: core.platform.now(),
          fiber,
          done,
          cancelledBy: null,
        },
      }),
  })
  return Effect.runPromise(Deferred.await(answer))
}

/**
 * A running job's outcome, for a request with the same kind and key. The same request answers
 * the same type, so a value this request does not answer is a bug.
 */
const answerOf = <A>(request: JobRequest<A>, outcome: Outcome): Outcome<A> => {
  if (Result.isFailure(outcome)) return Result.fail(outcome.failure)
  if (!request.answers(outcome.success))
    throw new Error(`A ${request.kind} request attached to a job that answers another type.`)
  return Result.succeed(outcome.success)
}

/** The work's own answer, unless the work itself stopped for the cancel. */
const finishedFirstOutcome = <A>(outcome: Outcome<A> | null): Outcome<A> | null =>
  outcome === null || (Result.isFailure(outcome) && outcome.failure._tag === "RunCancelled")
    ? null
    : outcome

/** How a job's work ended, when it was not interrupted. */
const outcomeOf = (exit: Exit.Exit<Outcome>): JobOutcome =>
  Exit.isSuccess(exit) && Result.isSuccess(exit.value) ? "done" : "failed"

const finishedFirst = (kind: JobKind): LoadpathError =>
  loadpathError(
    "NothingToCancel",
    `The ${kind} had just finished when the cancel arrived, so there was nothing left to cancel.`,
    "Nothing to do: read its result with results.summary.",
  )

/** The session ends: stop the job in progress, of any kind, and wait until it has. */
export const stopJob = async (core: Core): Promise<void> => {
  const job = core.job
  if (job.state === "idle") return
  await Effect.runPromise(Fiber.interrupt(job.fiber))
  await awaitJob(job)
}

/**
 * study.cancel: interrupt the running run or sweep, wait until it has stopped, and answer with
 * what really happened: cancelled only if the job ended cancelled, not if it finished first.
 */
export const cancelJob = async (core: Core, author: Author): Promise<Outcome<Cancelled>> => {
  const job = core.job
  if (job.state === "idle" || !CANCELLABLE[job.kind])
    return Result.fail(nothingToCancel(job.state === "idle" ? null : job.kind))
  const cancelled = CANCELS[job.kind]
  setJob(core, { type: "cancelling", done: job.done, by: author })
  await Effect.runPromise(Fiber.interrupt(job.fiber))
  const outcome = await awaitJob(job)
  return Result.isFailure(outcome) && outcome.failure._tag === "RunCancelled"
    ? Result.succeed({ cancelled })
    : Result.fail(finishedFirst(job.kind))
}
