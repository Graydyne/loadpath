import { totalmem } from "node:os"
import { Effect, Semaphore } from "effect"

/*
 * Every mesh this process makes reserves its estimated peak memory (estimate.ts) from one pool
 * before Gmsh starts, as every solve takes its threads from one core pool (solver-calculix
 * cores.ts). Study tabs run in one process, so meshes started in several tabs at once wait for
 * each other instead of together passing what the machine has. A mesh that would not fit even
 * alone is refused before it gets here (meshTooLarge); the process memory cap stays the last guard.
 */

/** Reservations are counted in megabytes, so a pool of many gigabytes stays a small count. */
const UNIT = 1e6

export interface MemoryPool {
  /** Bytes all meshes of this process share. */
  readonly total: number
  /** Run `effect` holding `bytes` of the pool (at most all of it); waits until they are free. */
  readonly withBytes: (
    bytes: number,
  ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** The most bytes held at once so far. */
  readonly peak: () => number
}

export const makeMemoryPool = (total: number): MemoryPool => {
  const units = Math.max(1, Math.floor(total / UNIT))
  const semaphore = Semaphore.makeUnsafe(units)
  let held = 0
  let peak = 0
  return {
    total,
    withBytes: (bytes) => (effect) => {
      const n = Math.min(units, Math.max(1, Math.ceil(bytes / UNIT)))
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
    peak: () => peak * UNIT,
  }
}

/** The share of physical memory meshes may hold together: the machine's cap for one tool child. */
const MESH_SHARE = 0.75

/** The process's pool: read once, here, at the edge. */
export const meshMemory: MemoryPool = makeMemoryPool(MESH_SHARE * totalmem())
