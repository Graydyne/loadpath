import { it } from "@effect/vitest"
import { Effect, Fiber } from "effect"
import { describe, expect } from "vitest"
import { untilSettled } from "../src/index.ts"

/** Work that notices the abort, then takes `ms` more to stop, and records when it has. */
const slowToStop = (ms: number, log: string[]) => (signal: AbortSignal) =>
  new Promise<string>((resolve, reject) => {
    signal.addEventListener("abort", () => {
      log.push("aborted")
      setTimeout(() => {
        log.push("stopped")
        reject(new Error("aborted"))
      }, ms)
    })
  })

describe("untilSettled", () => {
  it.live("an interruption completes only after the work has stopped", () =>
    Effect.gen(function* () {
      const log: string[] = []
      const fiber = yield* Effect.forkChild(untilSettled(slowToStop(200, log)))
      yield* Effect.sleep("20 millis")
      yield* Fiber.interrupt(fiber)
      log.push("interrupted")
      expect(log).toEqual(["aborted", "stopped", "interrupted"])
    }),
  )

  it.effect("succeeds with the value and turns a rejection into a defect", () =>
    Effect.gen(function* () {
      expect(yield* untilSettled(() => Promise.resolve(7))).toBe(7)
      const exit = yield* Effect.exit(untilSettled(() => Promise.reject(new Error("boom"))))
      expect(exit._tag).toBe("Failure")
    }),
  )
})
