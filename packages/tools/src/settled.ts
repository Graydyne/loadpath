import { Effect } from "effect"

/**
 * Promise work that takes an AbortSignal, as an effect. Interrupting the effect aborts the signal
 * and then waits for the promise to settle, so the work (and every tool process it started) has
 * stopped before the interruption completes. Effect.promise given a signal-taking function aborts
 * but does not wait. A rejected promise is a defect, as with Effect.promise.
 */
export const untilSettled = <A>(work: (signal: AbortSignal) => Promise<A>): Effect.Effect<A> =>
  Effect.callback<A>((resume, signal) => {
    const settled = work(signal).then(
      (value) => resume(Effect.succeed(value)),
      (error: unknown) => resume(Effect.die(error)),
    )
    return Effect.promise(() => settled)
  })
