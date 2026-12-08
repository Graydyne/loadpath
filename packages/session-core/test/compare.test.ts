import { emptyStudy } from "@loadpath/study"
import { Effect, Result } from "effect"
import { describe, expect, it } from "vitest"
import { dropRuns, keepPrevious, previousRun } from "../src/compare.ts"
import type { Solved } from "../src/services.ts"
import type { KeptPrevious, RunResults } from "../src/state.ts"

/*
 * What the session keeps for comparing runs: the run before the last one, never two, its fields
 * released when it is too large, and nothing once another study is opened.
 */

const unused = () => Result.fail(new Error("not part of this test") as never)

/** A run whose fields cost `bytes`, counting how often they were released. */
const run = (bytes: number) => {
  const released = { count: 0 }
  const solved = {
    summary: {} as Solved["summary"],
    snapshot: {} as Solved["snapshot"],
    meshKey: "m",
    bytes,
    release: () => void (released.count += 1),
    keep: () => null,
    probe: unused,
    render: unused,
    list: unused,
    export: () => Effect.die("unused"),
    report: () => Effect.die("unused"),
  } satisfies Solved
  const results: RunResults = { study: emptyStudy, solved, onTheseTools: true }
  return { results, released }
}

const session = () => ({ previous: null as KeptPrevious | null })

describe("keeping the previous run", () => {
  it("keeps the last good run when a new one lands, and releases the one before it", () => {
    const core = session()
    const [a, b] = [run(10), run(10)]
    keepPrevious(core, null)
    expect(core.previous).toBeNull()
    keepPrevious(core, a.results)
    expect(core.previous).toEqual({ results: a.results, fields: "kept" })
    keepPrevious(core, b.results)
    expect(core.previous?.results).toBe(b.results)
    expect(a.released.count).toBe(1)
    expect(b.released.count).toBe(0)
    expect(Result.isSuccess(previousRun(core))).toBe(true)
  })

  it("keeps only the numbers of a run too large to keep twice", () => {
    const core = session()
    const big = run(2_000)
    keepPrevious(core, big.results, 1_000)
    expect(big.released.count).toBe(1)
    expect(core.previous?.fields).toBe("dropped")
    const read = previousRun(core)
    expect(Result.isFailure(read) && read.failure.message).toBe(
      "The previous run's result fields were not kept, to save memory; only its numbers were.",
    )
    // Released once only: a dropped run's fields are not released again when it is replaced.
    keepPrevious(core, run(10).results, 1_000)
    expect(big.released.count).toBe(1)
  })

  it("drops both runs when another study is opened", () => {
    const core = session()
    const [a, b] = [run(10), run(10)]
    keepPrevious(core, a.results)
    dropRuns(core, b.results)
    expect(core.previous).toBeNull()
    expect([a.released.count, b.released.count]).toEqual([1, 1])
    const read = previousRun(core)
    expect(Result.isFailure(read) && read.failure._tag).toBe("NoResults")
  })
})
