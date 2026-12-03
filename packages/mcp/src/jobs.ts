import type { Backend } from "./backend.ts"
import type { BackendResult } from "./errors.ts"

/*
 * Long calls (study.run, study.sweep) outlive MCP client timeouts. A tool starts the command as a
 * job and waits a bounded time; if the job is still going, the tool answers "still running" and
 * the job keeps going. A later call attaches to the same job instead of starting another, and a
 * finished job's result is handed to the next call that asks for it.
 */

export type JobKind = "run" | "sweep"

export interface Job {
  readonly kind: JobKind
  /** What was asked (the sweep's arguments); a call with another key cannot attach. */
  readonly key: string
  readonly startedAt: number
  readonly promise: Promise<BackendResult>
  readonly state: () => { readonly stage: string | null; readonly pct: number }
  readonly result: () => BackendResult | null
}

export interface Jobs {
  /** The job of this kind still in flight, if any. */
  readonly active: (kind: JobKind) => Job | null
  /** A finished job of this kind and key whose result nobody has read yet; reading clears it. */
  readonly takeFinished: (kind: JobKind, key: string) => BackendResult | null
  readonly start: (kind: JobKind, key: string, work: () => Promise<BackendResult>) => Job
  /**
   * Wait for the job up to `ms`, reporting progress; "timeout" if it is still running when the
   * time is up or `signal` aborts (the client cancelled the call; the job keeps going).
   */
  readonly wait: (
    job: Job,
    ms: number,
    onProgress: (pct: number, message: string) => Promise<void>,
    signal: AbortSignal,
  ) => Promise<BackendResult | "timeout">
}

export const createJobs = (backend: Backend): Jobs => {
  const jobs = new Map<JobKind, { job: Job; collected: boolean }>()

  const active = (kind: JobKind): Job | null => {
    const entry = jobs.get(kind)
    return entry !== undefined && entry.job.result() === null ? entry.job : null
  }

  return {
    active,
    takeFinished: (kind, key) => {
      const entry = jobs.get(kind)
      if (entry === undefined || entry.collected || entry.job.key !== key) return null
      const result = entry.job.result()
      if (result === null) return null
      entry.collected = true
      return result
    },
    start: (kind, key, work) => {
      let result: BackendResult | null = null
      let stage: string | null = null
      let pct = 0
      const stop = backend.subscribe((event) => {
        if (event.type === "run.progress") {
          stage = event.stage
          pct = event.pct
        }
      })
      const promise = work().then(
        (r) => {
          result = r
          stop()
          return r
        },
        (error: unknown) => {
          stop()
          result = {
            ok: false,
            error: {
              code: "InternalError",
              message: `The ${kind} failed unexpectedly: ${error instanceof Error ? error.message : String(error)}.`,
              fix: "Call study_snapshot to see the study state, then try again.",
            },
          }
          return result
        },
      )
      const job: Job = {
        kind,
        key,
        startedAt: Date.now(),
        promise,
        state: () => ({ stage, pct }),
        result: () => result,
      }
      jobs.set(kind, { job, collected: false })
      return job
    },
    wait: async (job, ms, onProgress, signal) => {
      let last = -1
      const report = (stage: string | null, pct: number) => {
        if (pct <= last) return
        last = pct
        void onProgress(pct, stage === null ? job.kind : `${job.kind}: ${stage}`)
      }
      const initial = job.state()
      report(initial.stage, initial.pct)
      const stop = backend.subscribe((event) => {
        if (event.type === "run.progress") report(event.stage, event.pct)
      })
      let timer: ReturnType<typeof setTimeout> | undefined
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), ms)
      })
      const cancelled = new Promise<"timeout">((resolve) => {
        if (signal.aborted) resolve("timeout")
        else signal.addEventListener("abort", () => resolve("timeout"), { once: true })
      })
      try {
        const outcome = await Promise.race([job.promise, timeout, cancelled])
        if (outcome !== "timeout") {
          const entry = jobs.get(job.kind)
          if (entry?.job === job) entry.collected = true
        }
        return outcome
      } finally {
        clearTimeout(timer)
        stop()
      }
    },
  }
}

/** What a timed-out call says. Starts with "still running:" so agents recognise it. */
export const stillRunning = (job: Job, retry: string): string => {
  const { stage, pct } = job.state()
  const seconds = Math.round((Date.now() - job.startedAt) / 1000)
  return `still running: the ${job.kind === "run" ? "study run" : "sweep"} is at ${stage ?? "starting"}, ${Math.round(pct)}%, after ${seconds} s. It was not cancelled and keeps going on its own. Do not start it again: ${retry}`
}
