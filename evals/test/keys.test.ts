import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { KEY_BAND, movesSoFar, staleKeys } from "../src/keys.ts"
import { loadTasks, needsKey } from "../src/task.ts"
import { PIN_TOLERANCE, keySafetyFactor, pinnedSafetyFactor } from "./pinned-setup.ts"

/*
 * The answer keys (each task's `reference`) are what the current solver gives. They once were not:
 * 83044a5 moved the L-bracket's safety factor from 4.73 to 4.44, its sample's pin followed, and
 * two tasks kept 4.733 behind a 15 % grading tolerance.
 */

const loaded = await loadTasks()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const tasks = loaded.success

describe("the answer keys", () => {
  const pinned = tasks.flatMap((task) => {
    const pin = pinnedSafetyFactor(task)
    const key = keySafetyFactor(task)
    return pin === null || key === null ? [] : [{ id: task.id, pin, key }]
  })

  it("finds the tasks that solve a pinned sample's setup", () => {
    expect(pinned.map((p) => p.id)).toEqual([
      "bracket-check",
      "bracket-lbf",
      "bracket-max-load",
      "bracket-undo-material",
      "robot-arm-payload",
    ])
  })

  it.each(pinned)("$id: the key is the pinned sample's safety factor", ({ id, pin, key }) => {
    expect(
      Math.abs(key / pin - 1),
      `${id}: the key gives ${key.toFixed(3)}, the pinned sample ${pin.toFixed(3)}: run bun run --cwd evals references`,
    ).toBeLessThanOrEqual(PIN_TOLERANCE)
  })

  it("were all solved since a solver change last moved a frozen benchmark value", async () => {
    const moves = await movesSoFar()
    const old = tasks
      .filter(needsKey)
      .filter((t) => t.reference?.solved?.moves !== moves)
      .map((t) => t.id)
    expect(old, "run bun run --cwd evals references").toEqual([])
  })
})

describe("a scripted run against its key", () => {
  it("calls a key stale long before an agent's 15 % would notice", () => {
    expect(staleKeys({ safetyFactor: 4.733 }, { safetyFactor: 4.4397 })).toEqual([
      "the key safetyFactor 4.733 is stale, the solver now gives 4.44: run bun run --cwd evals references",
    ])
  })

  it("holds reported values and a number the run no longer has, and lets rounding through", () => {
    const key = { peakStress: 100, values: { maxLoad: 1000 } }
    expect(
      staleKeys(key, { peakStress: 100 * (1 + KEY_BAND / 2), values: { maxLoad: 1000 } }),
    ).toEqual([])
    expect(staleKeys(key, { values: { maxLoad: 1020 } })).toHaveLength(2)
  })
})
