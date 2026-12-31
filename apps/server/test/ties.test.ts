import { describe, expect, it } from "vitest"
import type { Vec3 } from "@loadpath/contracts"
import {
  FACE_ID,
  answer,
  example,
  newSession,
  ok,
  refinesAtSingularities,
  solve,
  textsOf,
} from "./helpers.ts"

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
  it("stretches as one bar with every bonded face connected", async () => {
    const session = newSession()
    for (const c of splitBar) await ok(session, c)
    const summary = await solve(session)
    // PL/AE over the 100 mm of steel: 10 kN × 100 mm / (100 mm² × 200 GPa) = 0.05 mm.
    expect(summary.peaks.displacement.value).toBeGreaterThan(0.05 * 0.98)
    expect(summary.peaks.displacement.value).toBeLessThan(0.05 * 1.02)
    // Nothing left unconnected: what the check says of the stress is tested below.
    expect(summary.quality.checks.find((c) => c.id === "ties")?.value).toBe(0)
    expect(summary.verdict.notes).toContain(
      "The tip half is bonded to the root half across a 0.1 mm gap.",
    )
    // Each half on its own balances its load or support against the force the tie passes it.
    const balance = summary.quality.checks.find((c) => c.id === "bodyBalance")
    expect(balance?.status, balance?.message).toBe("pass")
    for (const text of textsOf(summary)) expect(text).not.toMatch(FACE_ID)
  }, 120_000)
})

/** The split bar at a mesh size, and what its bond check says. */
const tied = async (size: string) => {
  const session = newSession()
  for (const c of splitBar) await ok(session, c.cmd === "mesh.set" ? { ...c, size } : c)
  const summary = await solve(session)
  return { summary, ties: summary.quality.checks.find((c) => c.id === "ties") }
}

/*
 * CalculiX's *TIE disturbs the stress beside a bond whose two meshes do not line up: this bar
 * carries 100 MPa everywhere, and read 89 to 119 MPa there while the check said all was well.
 */
describe("stress beside a bond whose meshes do not line up", () => {
  it("says so when the safety factor is read there, and does not pass the bond", async () => {
    const { summary, ties } = await tied("2.5 mm")
    expect(ties?.status).toBe("warn")
    expect(ties?.message).toBe(
      "The safety factor is read beside the bond between the root half and the tip half, where the two meshes don't line up. Stress there can read too high or too low. A finer mesh won't fix this. If the parts really touch in the design, close the gap in the CAD.",
    )
    expect(ties?.fix).toBeUndefined()
    expect(summary.quality.badge).not.toBe("green")
  }, 120_000)

  it("says nothing when every node has its partner across the gap", async () => {
    const { summary, ties } = await tied("5 mm")
    expect(summary.peaks.vonMises.value).toBeCloseTo(100, 2)
    expect(ties).toMatchObject({
      status: "pass",
      message: "Every bonded face is connected: the root half and the tip half across 0.1 mm.",
    })
  }, 120_000)
})

describe("the verdict diff when a connection changes between runs", () => {
  it("says the connection changed and does not blame the part", async () => {
    const session = newSession()
    for (const c of splitBar) await ok(session, c)
    await solve(session)
    await ok(session, { cmd: "contact.set", kind: "free", between: ["body1", "body2"] })
    // Left free, the tip half needs its own supports; it is pulled against its own end.
    for (const [normal, near] of [
      ["-X", [50.1, 0, 0]],
      ["-Y", [75, -5, 0]],
      ["-Z", [75, 0, -5]],
    ] as const)
      await ok(session, {
        cmd: "support.add",
        kind: "sliding",
        target: { query: { kind: "plane", normal, near, count: 1 } },
      })
    const summary = await solve(session)
    expect(summary.diff?.partChanged).toBe(false)
    expect(summary.diff?.text).toContain(
      "Connections: the root half and the tip half bonded → apart.",
    )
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

/** Distance from `p` to the outline of the strap's bonded face (x [30, 70], y [15, 35], z 5 to 5.1). */
const toBondEdge = ([x, y, z]: Vec3): number => {
  const dz = z < 5 ? 5 - z : z > 5.1 ? z - 5.1 : 0
  const inside = x > 30 && x < 70 && y > 15 && y < 35
  const toSide = inside
    ? Math.min(x - 30, 70 - x, y - 15, 35 - y)
    : Math.hypot(Math.max(30 - x, 0, x - 70), Math.max(15 - y, 0, y - 35))
  return Math.hypot(toSide, dz)
}

describe("a peak where a bond across a gap ends", () => {
  it("is a singularity of the joint: never the trusted peak, never a refinement", async () => {
    const session = newSession()
    const setup = [
      { cmd: "geometry.import", path: example("lap-strap") },
      { cmd: "material.assign", custom: STEEL },
      { cmd: "contact.set", kind: "bonded", between: ["body1", "body2"] },
      { cmd: "mesh.set", size: "3 mm" },
      {
        cmd: "support.add",
        kind: "fixed",
        target: { query: { kind: "plane", normal: "-X", near: [0, 25, 2.5], count: 1 } },
      },
      {
        cmd: "load.add",
        kind: "force",
        target: { query: { kind: "plane", normal: "+X", near: [70, 25, 7.6], count: 1 } },
        value: "5 kN",
        direction: "+X",
      },
    ] as const
    for (const c of setup) await ok(session, c)
    const summary = await solve(session)
    const joint = summary.singularities.filter((s) => /edge of the bond/.test(s.region))
    expect(joint.length, JSON.stringify(summary.singularities)).toBeGreaterThan(0)
    for (const s of joint) {
      expect(s.region).toBe("the edge of the bond between the base plate and the strap")
      expect(s.why).toMatch(/edge of a bonded joint/)
      expect(s.advice).not.toMatch(/refine/i)
    }
    expect(refinesAtSingularities(summary, 2)).toEqual([])
    // The verdict is read at least the exclusion distance (0.4 of the 5 mm plate) from the bond's edge.
    expect(toBondEdge(summary.peaks.governing?.at ?? [0, 0, 0])).toBeGreaterThanOrEqual(2 - 0.05)
    expect(textsOf(summary).filter((t) => FACE_ID.test(t))).toEqual([])
  }, 300_000)
})
