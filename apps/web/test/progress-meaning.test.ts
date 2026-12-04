import { type RunSnapshot, type RunStage, progressOf } from "@loadpath/contracts"
import { expect, it } from "vitest"
import { runActivity } from "../src/components/shell/RunControl"
import { IDLE, reduceRun, type Run } from "../src/state/run"

/*
 * The Run area's percent is the session's overall progress, for a run or a sweep alike: a sweep
 * on the server never moves its bar backwards at a new variant (audit #5).
 */

/** What apps/server/src/pipeline/run.ts reports during one analysis. */
const SERVER_RUN: readonly (readonly [RunStage, number])[] = [
  ["meshing", 0],
  ["solving", 0],
  ["checking-singularities", 0],
  ["post", 0],
  ["post", 1],
]

it("a 3-value sweep on the server never moves its bar backwards", () => {
  const author = { kind: "agent", name: "Claude" } as const
  let run: Run = IDLE
  const shown: number[] = []
  for (let index = 0; index < 3; index++)
    for (const [stage, within] of SERVER_RUN) {
      const progress = progressOf(stage, within, { index, of: 3 })
      run = reduceRun(run, { type: "progress", author, progress, at: shown.length })
      const busy: RunSnapshot = {
        state: "busy",
        kind: "sweep",
        progress,
        startedAt: "2026-01-01T00:00:00Z",
      }
      shown.push(runActivity(busy, run)?.total ?? -1)
    }
  for (let k = 1; k < shown.length; k++) expect(shown[k]).toBeGreaterThanOrEqual(shown[k - 1] ?? 0)
  expect(shown.at(-1)).toBe(100)
})
