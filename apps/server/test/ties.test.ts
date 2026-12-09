import { describe, expect, it } from "vitest"
import { FACE_ID, answer, example, newSession, ok, solve, textsOf } from "./helpers.ts"

/*
 * Bonded across a gap, through a real run (assemblies spec 03): the solve ties the two faces,
 * the `ties` check says every face is connected, and a bond that leaves part of its face with
 * nothing opposite refuses the run in words.
 */

const STEEL = { name: "Steel", E: "200 GPa", nu: 0.3, density: "7.85 g/cm^3", yield: "250 MPa" }

/** The split bar with its halves 0.1 mm apart, held by sliding supports and pulled with 10 kN. */
const splitBar = [
  { cmd: "geometry.import", path: example("split-bar-gap") },
  { cmd: "material.assign", custom: STEEL },
  { cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] },
  { cmd: "mesh.set", size: "2.5 mm" },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-X", near: [0, 0, 0], count: 1 } },
  },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-Y", near: [25, -5, 0], count: 1 } },
  },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-Z", near: [25, 0, -5], count: 1 } },
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+X", near: [100.1, 0, 0], count: 1 } },
    value: "10 kN",
    direction: "+X",
  },
] as const

describe("a bar tied across a 0.1 mm gap", () => {
  it("stretches as one bar and says every bonded face is connected", async () => {
    const session = newSession()
    for (const c of splitBar) await ok(session, c)
    const summary = await solve(session)
    // PL/AE over the 100 mm of steel: 10 kN × 100 mm / (100 mm² × 200 GPa) = 0.05 mm.
    expect(summary.peaks.displacement.value).toBeGreaterThan(0.05 * 0.98)
    expect(summary.peaks.displacement.value).toBeLessThan(0.05 * 1.02)
    const ties = summary.quality.checks.find((c) => c.id === "ties")
    expect(ties).toMatchObject({ status: "pass", value: 0 })
    expect(ties?.message).toBe(
      "Every bonded face is connected: the root half and the tip half across 0.1 mm.",
    )
    expect(summary.verdict.notes).toContain(
      "The tip half is bonded to the root half across a 0.1 mm gap.",
    )
    for (const text of textsOf(summary)) expect(text).not.toMatch(FACE_ID)
  }, 120_000)
})

describe("a bond that leaves part of its face with nothing opposite", () => {
  it("refuses the run and says where", async () => {
    const session = newSession()
    const setup = [
      { cmd: "geometry.import", path: example("tie-offset-plates") },
      { cmd: "material.assign", custom: STEEL },
      { cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] },
      { cmd: "mesh.set", size: "4 mm" },
      {
        cmd: "support.add",
        kind: "fixed",
        target: { query: { kind: "plane", normal: "-Z", near: [50, 20, 0], count: 1 } },
      },
      {
        cmd: "load.add",
        kind: "force",
        target: { query: { kind: "plane", normal: "+Z", near: [50, 28, 10.1], count: 1 } },
        value: "1 kN",
        direction: "+Z",
      },
    ] as const
    for (const c of setup) await ok(session, c)
    const summary = (await answer(session, { cmd: "study.run" })).summary
    expect(summary.status).toBe("refused")
    expect(summary.verdict.headline).toBe("No result: part of a bonded joint is not connected.")
    const ties = summary.quality.checks.find((c) => c.id === "ties")
    expect(ties?.status).toBe("fail")
    // A fifth of either plate overhangs the other.
    expect(ties?.value).toBeGreaterThan(10)
    expect(ties?.value).toBeLessThan(25)
    expect(ties?.message).toMatch(
      /^Part of the (base|top) plate's bond to the (base|top) plate is not connected: \d+% of/,
    )
    expect(ties?.message).not.toMatch(FACE_ID)
    expect(ties?.fix).toMatchObject({ cmd: "mesh.refine" })
  }, 120_000)
})
