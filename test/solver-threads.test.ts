import { availableParallelism } from "node:os"
import { describe, expect, it } from "vitest"
import { CORES_PER_WORKER, defaultWorkers } from "../test-workers.ts"

describe("bun run test's solver threads", () => {
  it.each([1, 2, 4, 8, 18, 64])(
    "never ask for more than the %i cores of the machine at once",
    (cores) => {
      expect(defaultWorkers(cores) * CORES_PER_WORKER).toBeLessThanOrEqual(cores)
    },
  )

  it("are what this run's workers draw on", () => {
    const perWorker = Number(process.env.LOADPATH_SOLVER_CORES)
    expect(perWorker).toBeGreaterThanOrEqual(1)
    expect(defaultWorkers(availableParallelism()) * perWorker).toBeLessThanOrEqual(
      availableParallelism(),
    )
  })
})
