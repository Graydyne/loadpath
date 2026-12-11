import { availableParallelism } from "node:os"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
  coreBudget,
  makeCorePool,
  solveLinearStatic,
  solverCores,
  topClusterCores,
} from "../src/index.ts"

describe("the fastest core cluster", () => {
  it("is Apple silicon's perflevel0 and null where the machine has no clusters", () => {
    const m5Pro = "hw.nperflevels: 2\nhw.perflevel0.physicalcpu: 6\nhw.perflevel1.physicalcpu: 12\n"
    expect(topClusterCores(m5Pro)).toBe(6)
    expect(topClusterCores("hw.ncpu: 16\n")).toBeNull()
  })
})
import { runLive, workDir } from "./fixtures.ts"
import { oneTet } from "./one-tet.ts"

/** `n` tasks at once, each holding `threads` cores of `pool` for a few ms. */
const crowd = (pool: ReturnType<typeof makeCorePool>, n: number, threads: number) =>
  Effect.runPromise(
    Effect.all(
      Array.from({ length: n }, () => pool.withCores(threads)(Effect.sleep("5 millis"))),
      { concurrency: "unbounded" },
    ),
  )

/** A one-element solve asking for every core of the pool. */
const solveOneTet = () =>
  runLive(
    solveLinearStatic({
      mesh: oneTet(),
      materials: { all: { E: 1000, nu: 0.3, density: 0 } },
      supports: [{ kind: "fixed", nodes: [0, 1, 2] }],
      ties: [],
      contacts: [],
      connectors: [],
      loads: [{ kind: "faceForce", faces: [[0, 3]], total: [0, 0, -1] }],
      workDir: workDir(),
      threads: solverCores.total,
    }),
  )

describe("the solver core pool", () => {
  it("never lets concurrent solves hold more threads than it has cores", async () => {
    const pool = makeCorePool(4)
    await crowd(pool, 6, 3)
    expect(pool.peak()).toBe(3)
    await crowd(pool, 8, 2)
    expect(pool.peak()).toBe(4)
  })

  it("gives a solve that asks for more than the pool all of it, without waiting forever", async () => {
    const pool = makeCorePool(2)
    await crowd(pool, 3, 16)
    expect(pool.peak()).toBe(2)
    expect(pool.threadsFor(undefined)).toBe(2)
    expect(makeCorePool(18).threadsFor(undefined)).toBe(8)
  })

  it("takes its size from LOADPATH_SOLVER_CORES only when that is a whole number", () => {
    expect(coreBudget(18, "2")).toBe(2)
    expect(coreBudget(18, undefined)).toBe(18)
    expect(coreBudget(18, "0")).toBe(18)
    expect(coreBudget(18, "1.5")).toBe(18)
  })

  it("holds every ccx run: concurrent solves stay within the cores", async () => {
    const results = await Promise.all(Array.from({ length: 4 }, solveOneTet))
    expect(results.every((r) => r.displacement.every(Number.isFinite))).toBe(true)
    expect(solverCores.peak()).toBeGreaterThan(0)
    expect(solverCores.peak()).toBeLessThanOrEqual(solverCores.total)
    expect(solverCores.total).toBeLessThanOrEqual(availableParallelism())
  })
})
