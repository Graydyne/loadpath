import { emptyStudy } from "@loadpath/study"
import { Effect, Result } from "effect"
import { type ResultSummary, VersionSchema, loadpathError } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { dropRuns, keepPrevious, previousRun } from "../src/compare.ts"
import type { Solved } from "../src/services.ts"
import type { KeptPrevious, RunResults } from "../src/state.ts"

/*
 * What the session keeps for comparing runs: the run before the last one, never two, its fields
 * released when it is too large, and nothing once another study is opened.
 */

const unused = () =>
  Result.fail(loadpathError("InternalError", "Not part of this test.", "Nothing to do."))

/** A run with no numbers: what keeping and dropping runs needs of a summary. */
const summary: ResultSummary = {
  analysis: "modal",
  status: "refused",
  verdict: {
    outcome: "refused",
    headline: "Refused.",
    detail: "No numbers.",
    pass: null,
    motion: null,
    missed: [],
    notes: [],
  },
  quality: { badge: "red", checks: [] },
  mesh: { nodes: 0, elements: 0, size: 2 },
  run: {
    toolchain: {
      loadpath: VersionSchema.make("0.0.0"),
      ccx: VersionSchema.make("2.24"),
      linearSolver: "pastix",
      gmsh: VersionSchema.make("4.15.2"),
      occ: VersionSchema.make("8.0.2"),
      elementType: "C3D10",
      meshSize: 2,
    },
    change: null,
  },
  units: { length: "mm", force: "N", stress: "MPa" },
  modes: [],
  massParticipation: { x: 0, y: 0, z: 0 },
  rigidModes: { count: 0, motions: "" },
}

/** A run whose fields cost `bytes`, counting how often they were released. */
const run = (bytes: number) => {
  const released = { count: 0 }
  const solved = {
    summary,
    snapshot: { finishedAt: "2026-12-08T12:00:00.000Z", summary, skin: null, fields: null },
    meshKey: "m",
    bytes,
    release: () => void (released.count += 1),
    keep: () => null,
    probe: unused,
    render: unused,
    list: unused,
    export: () => Effect.die("unused"),
    report: () => Effect.die("unused"),
    converge: () => Effect.die("unused"),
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
