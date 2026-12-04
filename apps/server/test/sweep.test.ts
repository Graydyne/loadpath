import { describe, expect, it } from "vitest"
import { example, newSession, ok } from "./helpers.ts"

const disp = (row: Record<string, unknown> | undefined): number =>
  (row?.["metrics"] as { readonly maxDisplacement: number } | undefined)?.maxDisplacement ?? NaN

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
    const rows = (sweep.value as { rows: Record<string, unknown>[] }).rows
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
