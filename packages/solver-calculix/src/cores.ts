import { availableParallelism } from "node:os"
import { Effect, Semaphore } from "effect"

/*
 * Every ccx this process starts draws its threads from one pool of cores, so concurrent solves (a
 * sweep, a re-solve, the benchmark suite) share the machine instead of each taking 8 threads. A
 * solve waits until its threads are free; it never runs with fewer than it asked for, so the same
 * request runs the same way every time.
 */

/** ccx gains little past 8 threads on one solve (PaStiX and SPOOLES alike). */
export const MAX_THREADS_PER_SOLVE = 8

/**
 * The variable that sets this process's core budget (a whole number ≥ 1). The test runner sets it
 * (vitest.config.ts) so that its parallel workers together stay within the machine.
 */
export const SOLVER_CORES_ENV = "LOADPATH_SOLVER_CORES"

/** The budget a process gets: `LOADPATH_SOLVER_CORES` when it is a whole number ≥ 1, else `cores`. */
export const coreBudget = (cores: number, setting: string | undefined): number => {
  const n = Number(setting)
  return Number.isInteger(n) && n >= 1 ? n : Math.max(1, cores)
}

/**
 * The size of the fastest core cluster in `sysctl -a` output (Apple silicon's
 * `hw.perflevel0.physicalcpu`), or null on a machine without core clusters.
 */
export const topClusterCores = (sysctl: string): number | null => {
  const n = Number(/^hw\.perflevel0\.physicalcpu:\s*(\d+)\s*$/m.exec(sysctl)?.[1] ?? NaN)
  return Number.isInteger(n) && n >= 1 ? n : null
}

export interface CorePool {
  /** Cores all solves of this process share. */
  readonly total: number
  /** Threads a solve gets: what it asked for (default up to 8), never more than the pool. */
  readonly threadsFor: (requested: number | undefined) => number
  /** Run `effect` holding `threads` cores of the pool; waits until they are free. */
  readonly withCores: (
    threads: number,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** The most threads held at once so far. */
  readonly peak: () => number
}

export const makeCorePool = (total: number): CorePool => {
  const semaphore = Semaphore.makeUnsafe(total)
  let held = 0
  let peak = 0
  const threadsFor = (requested: number | undefined) =>
    Math.max(1, Math.min(Math.floor(requested ?? MAX_THREADS_PER_SOLVE), total))
  return {
    total,
    threadsFor,
    withCores: (threads) => (effect) => {
      const n = threadsFor(threads)
      return semaphore.withPermits(n)(
        Effect.acquireUseRelease(
          Effect.sync(() => {
            held += n
            peak = Math.max(peak, held)
          }),
          () => effect,
          () => Effect.sync(() => void (held -= n)),
        ),
      )
    },
    peak: () => peak,
  }
}

/** The process's pool: read once, here, at the edge. */
export const solverCores: CorePool = makeCorePool(
  coreBudget(availableParallelism(), process.env[SOLVER_CORES_ENV]),
)
