import { metricsOf, type SweepRow } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, newSession, ok, solve, valueOf } from "./helpers.ts"

const disp = (row: SweepRow | undefined): number =>
  row?.ok === true ? (row.metrics.maxDisplacement ?? NaN) : NaN

/** The rows of a sweep whose values all ran. */
const ranRows = (sweep: { readonly value: unknown }) =>
  valueOf("study.sweep", sweep).rows.map((row) => {
    if (!row.ok) throw new Error(`${row.value} did not run: ${row.error.message}`)
    return row
  })

describe("study.sweep", () => {
  it("runs each value through the full pipeline and returns a row with its verdict", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await ok(session, { cmd: "material.assign", material: "steel-1018" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "face.-X" })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.+X",
      value: "100 N",
      direction: "-Z",
    })
    await ok(session, { cmd: "study.set", targetSafetyFactor: 2 })
    await ok(session, { cmd: "mesh.set", size: "coarse" })
    const before = session.snapshot().version
    const sweep = await ok(session, {
      cmd: "study.sweep",
      parameter: { item: "load-1", field: "value" },
      values: ["100 N", "2 kN", "-5 N"],
    })
    const { rows } = valueOf("study.sweep", sweep)
    expect(rows).toHaveLength(3)
    const [small, large, invalid] = rows
    expect(small).toMatchObject({ value: "100 N", ok: true, metrics: { pass: true } })
    expect(large).toMatchObject({ value: "2 kN", ok: true, metrics: { pass: false } })
    // Linear: 20 times the load is 20 times the displacement.
    expect(disp(large)).toBeCloseTo(20 * disp(small), 3)
    expect(invalid).toMatchObject({ value: "-5 N", ok: false, error: { code: "InvalidCommand" } })
    // A sweep does not change the study or its history.
    const snap = session.snapshot()
    expect(snap.version).toBeGreaterThan(before)
    expect(snap.items.find((i) => i.id === "load-1")?.command).toMatchObject({ value: "100 N" })
    expect(snap.history).toHaveLength(6)
    expect(snap.results).toBeNull()
  })
})

const setUp = async (loads: readonly string[]) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "steel-1018" },
      { cmd: "support.add", kind: "fixed", target: "face.-X" },
      ...loads.map((value) => ({
        cmd: "load.add",
        kind: "force",
        target: "face.+X",
        value,
        direction: "-Z",
      })),
      { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "1 mm" },
      { cmd: "mesh.set", size: "coarse" },
    ],
  })
  return session
}
// A 2-value sweep of the robot arm's load took about two minutes and solved again the 100 N case
// it had just solved. In a linear static study with one load, the response is the load times a
// fixed field: a value already solved is reused, and the others are that run scaled.
describe("a linear load sweep", () => {
  const rowsOf = ranRows

  it("reuses the run it has and scales it for the other values, as a solve would give", async () => {
    const session = await setUp(["100 N"])
    await solve(session)
    const sweep = await ok(session, {
      cmd: "study.sweep",
      parameter: { item: "load-1", field: "value" },
      values: ["100 N", "2 kN"],
    })
    const [same, scaled] = rowsOf(sweep)
    expect(same?.basis).toEqual({ kind: "reused" })
    expect(scaled?.basis).toEqual({ kind: "scaled", from: "100 N", factor: 20 })

    // The same value solved: every number the row judges by agrees within solver noise.
    await ok(session, { cmd: "item.update", id: "load-1", patch: { value: "2 kN" } })
    const solved = await solve(session)
    const direct = { metrics: metricsOf(solved), headline: solved.verdict.headline }
    // Solver noise: the two solves agree to about 1e-6 of each value.
    for (const key of ["minSafetyFactor", "peakVonMises", "maxDisplacement"] as const) {
      const want = direct.metrics[key] ?? NaN
      expect(Math.abs((scaled?.metrics[key] ?? NaN) / want - 1), key).toBeLessThan(1e-5)
    }
    expect(scaled).toMatchObject({
      headline: direct.headline,
      metrics: {
        pass: direct.metrics.pass,
        badge: direct.metrics.badge,
        singularities: direct.metrics.singularities,
      },
    })
  })

  it("gives no verdict to a scaled value that moves too far for a linear analysis", async () => {
    // Soft and strong, with no displacement limit: only how far it moves can spoil the verdict.
    const session = await setUp(["1 N"])
    await ok(session, {
      cmd: "material.assign",
      custom: { name: "Typo", E: "210 MPa", nu: 0.3, density: "7.8 g/cm^3", yield: "500 MPa" },
    })
    await ok(session, { cmd: "study.set", maxDisplacement: null })
    const moved = (await solve(session)).peaks.displacement.value ?? NaN
    const sweep = await ok(session, {
      cmd: "study.sweep",
      parameter: { item: "load-1", field: "value" },
      values: ["1 N", `${Math.ceil(100 / moved)} N`],
    })
    const [small, far] = rowsOf(sweep)
    expect(small?.metrics.pass).toBe(true)
    expect(far?.basis).toMatchObject({ kind: "scaled" })
    expect(far?.metrics.minSafetyFactor).toBeGreaterThan(2)
    expect(far?.metrics.pass).toBeNull()
    expect(small?.metrics.unreliable).toBeNull()
    expect(far?.metrics.unreliable).toMatch(/^the part moves \d+ % of its size/)
    expect(far?.headline).toMatch(/^No verdict: the part moves/)
  })

  it("solves the first value without a run and scales the rest from it", async () => {
    const session = await setUp(["100 N"])
    const sweep = await ok(session, {
      cmd: "study.sweep",
      parameter: { item: "load-1", field: "value" },
      values: ["300 N", "600 N"],
    })
    const [first, second] = rowsOf(sweep)
    expect(first?.basis).toEqual({ kind: "solved" })
    expect(second?.basis).toEqual({ kind: "scaled", from: "300 N", factor: 2 })
    expect(second?.metrics["maxDisplacement"]).toBeCloseTo(
      2 * (first?.metrics["maxDisplacement"] ?? NaN),
      9,
    )
  })

  it("solves every value when another load stays as it is", async () => {
    const session = await setUp(["100 N", "50 N"])
    const sweep = await ok(session, {
      cmd: "study.sweep",
      parameter: { item: "load-1", field: "value" },
      values: ["200 N", "400 N"],
    })
    expect(rowsOf(sweep).map((r) => r.basis)).toEqual([{ kind: "solved" }, { kind: "solved" }])
  })
})
