import { join } from "node:path"
import type { ProbeResult } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { answer, example, newSession, ok, solve, tempDir, testSession, textsOf } from "./helpers.ts"

/*
 * Bodies and their materials through a real run (assemblies spec 01): two bonded strips, steel
 * and aluminium, pulled along their length. Each strip's stress is its stiffness share (σ = E F /
 * ΣEA: 148.1 MPa in the steel, 51.85 MPa in the aluminium), each is judged by its own yield, and
 * the verdict names the body that governs.
 */

const STEEL = { name: "Steel", E: "200 GPa", nu: 0.3, density: "7.85 g/cm^3", yield: "250 MPa" }
const ALUMINIUM = {
  name: "Aluminium",
  E: "70 GPa",
  nu: 0.3,
  density: "2.7 g/cm^3",
  yield: "40 MPa",
}

const bimetal = [
  { cmd: "geometry.import", path: example("bimetal-bar") },
  { cmd: "material.assign", custom: STEEL, target: "body1" },
  { cmd: "material.assign", custom: ALUMINIUM, target: "body2" },
  { cmd: "mesh.set", size: "2.5 mm" },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-X" } },
  },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-Y", near: [50, 0, 2.5], count: 1 } },
  },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-Z" } },
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+X", near: [100, 5, 2.5], count: 1 } },
    value: "7407.407 N",
    direction: "+X",
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+X", near: [100, 15, 2.5], count: 1 } },
    value: "2592.593 N",
    direction: "+X",
  },
] as const

describe("a run on two bodies of two materials", () => {
  it("gives each body its own peak and safety factor, and names the governing body", async () => {
    const session = newSession()
    for (const c of bimetal) await ok(session, c)
    const summary = await solve(session)
    const bodies = summary.bodies ?? []
    expect(bodies.map((b) => [b.body, b.name, b.material])).toEqual([
      ["body1", "the steel strip", "Steel"],
      ["body2", "the aluminium strip", "Aluminium"],
    ])
    const [steel, aluminium] = bodies
    // The averaged peak sits at a support corner a little above the uniform value: within 5%.
    expect(steel?.peakVonMises).toBeGreaterThan(148.15 * 0.95)
    expect(steel?.peakVonMises).toBeLessThan(148.15 * 1.05)
    expect(aluminium?.peakVonMises).toBeGreaterThan(51.85 * 0.95)
    expect(aluminium?.peakVonMises).toBeLessThan(51.85 * 1.05)
    // Each by its own yield: the aluminium (40 / 51.85 < 1) governs, not the steel (250 / 148).
    expect(aluminium?.minSafetyFactor).toBeLessThan(1)
    expect(steel?.minSafetyFactor).toBeGreaterThan(1.5)
    expect(summary.peaks.governing?.body).toBe("body2")
    expect(summary.peaks.safetyFactor.min).toBeCloseTo(aluminium?.minSafetyFactor ?? 0, 1)
    expect(summary.limits.yield).toBe(40)
    expect(summary.verdict.outcome).toBe("yields")
    // Nobody said how the strips meet: the result says what was assumed.
    expect(summary.verdict.notes).toContain(
      "The steel strip and the aluminium strip touch, so they were solved as glued together. If the joint can open or slip, set it to contact.",
    )
    const balance = summary.quality.checks.find((c) => c.id === "bodyBalance")
    expect(balance?.status, balance?.message).toBe("pass")
    for (const text of textsOf(summary)) expect(text).not.toMatch(/\bbody[0-9]+\b|\bb[0-9]+\b/)
  })

  it("says in the verdict diff which body the weakest spot moved to", async () => {
    const session = newSession()
    for (const c of bimetal) await ok(session, c)
    await solve(session)
    // A stronger aluminium: the steel strip governs now.
    await ok(session, {
      cmd: "material.assign",
      custom: { ...ALUMINIUM, yield: "400 MPa" },
      target: "body2",
    })
    const after = await solve(session)
    expect(after.peaks.governing?.body).toBe("body1")
    const text = after.diff?.text ?? ""
    expect(text).toMatch(
      /The weakest spot moved from the aluminium strip, at [^.]*, to the steel strip, at /,
    )
    expect(text).not.toMatch(/now no verdict/)
    expect(text).not.toMatch(/\bbody[0-9]+\b/)
  }, 240_000)
})

const pointOf = (p: ProbeResult) => {
  if (!("at" in p && "vonMises" in p)) throw new Error("expected a point probe")
  return p
}
const regionOf = (p: ProbeResult) => {
  if ("at" in p || !("vonMises" in p)) throw new Error("expected a region probe")
  return p
}

const probes = async (s: Session) => ({
  steel: pointOf(await answer(s, { cmd: "results.probe", at: [50, 9.9, 2.5] })),
  aluminium: pointOf(await answer(s, { cmd: "results.probe", at: [50, 10.1, 2.5] })),
  outer: regionOf(
    await answer(s, {
      cmd: "results.probe",
      at: { query: { kind: "plane", normal: "+Y", near: [50, 20, 2.5], count: 1 } },
    }),
  ),
})

const expectEachBodyItsOwn = ({ steel, aluminium, outer }: Awaited<ReturnType<typeof probes>>) => {
  // Either side of the bond, a hair's breadth apart: each strip's own stress, not a blend.
  expect(steel.body).toBe("the steel strip")
  expect(steel.vonMises).toBeGreaterThan(148.15 * 0.95)
  expect(steel.vonMises).toBeLessThan(148.15 * 1.05)
  expect(steel.safetyFactor).toBeCloseTo(250 / steel.vonMises, 6)
  expect(aluminium.body).toBe("the aluminium strip")
  expect(aluminium.vonMises).toBeGreaterThan(51.85 * 0.95)
  expect(aluminium.vonMises).toBeLessThan(51.85 * 1.05)
  expect(aluminium.safetyFactor).toBeCloseTo(40 / aluminium.vonMises, 6)
  // The aluminium's outer side reads the aluminium only.
  expect(outer.body).toBe("the aluminium strip")
  expect(outer.vonMises.max).toBeLessThan(51.85 * 1.1)
}

describe("a steel block with an aluminium block bonded on top, pressed down", () => {
  it("carries the pressure's resultant to its base, and each block balances on its own", async () => {
    const session = newSession()
    const setup = [
      { cmd: "geometry.import", path: example("stacked-blocks") },
      { cmd: "material.assign", custom: STEEL, target: "body1" },
      { cmd: "material.assign", custom: { ...ALUMINIUM, nu: 0.33 }, target: "body2" },
      {
        cmd: "support.add",
        kind: "fixed",
        target: { query: { kind: "plane", normal: "-Z", near: [20, 10, 0], count: 1 } },
      },
      {
        cmd: "load.add",
        kind: "pressure",
        target: { query: { kind: "plane", normal: "+Z", near: [20, 10, 20], count: 1 } },
        value: "10 MPa",
      },
    ] as const
    for (const c of setup) await ok(session, c)
    const summary = await solve(session)
    const total = [0, 1, 2].map((k) => summary.reactions.reduce((s, r) => s + (r.force[k] ?? 0), 0))
    // 10 MPa on the 20 × 20 mm top: 4 kN, straight down, so the base pushes 4 kN up.
    expect(Math.abs(Math.hypot(...total) / 4000 - 1)).toBeLessThan(1e-3)
    expect(total[2]).toBeGreaterThan(0)
    const balance = summary.quality.checks.find((c) => c.id === "bodyBalance")
    expect(balance?.status, balance?.message).toBe("pass")
  })
})

describe("a probe on a part of two materials", () => {
  it("reads the stress and safety factor of the body it is in, and says which body", async () => {
    const dir = tempDir("loadpath-bodies-")
    const file = join(dir, "bimetal.loadpath.json")
    const session = testSession({ workDir: dir })
    for (const c of bimetal) await ok(session, c)
    await ok(session, { cmd: "study.save", path: file })
    await solve(session)
    expectEachBodyItsOwn(await probes(session))
    // A list across the bond steps from the steel's stress to the aluminium's, with no blend.
    const listed = await answer(session, {
      cmd: "results.list",
      path: { from: [50, 1, 2.5], to: [50, 19, 2.5], points: 10 },
      fields: ["vonMises", "safetyFactor"],
    })
    if (listed.format !== "json") throw new Error("json by default")
    for (const [, , y, , vm, sf] of listed.rows) {
      const steel = Number(y) < 10
      const expected = steel ? 148.15 : 51.85
      expect(Math.abs(Number(vm) / expected - 1), `σvm at y = ${y}`).toBeLessThan(0.05)
      expect(Number(sf)).toBeCloseTo((steel ? 250 : 40) / Number(vm), 2)
    }
    // Opened again from the kept results, with no new solve: the same.
    const reopened = testSession({ workDir: dir })
    await ok(reopened, { cmd: "study.open", path: file })
    expectEachBodyItsOwn(await probes(reopened))
  })
})

describe("the stress drawn on a part of two materials", () => {
  it("jumps where the strips meet: each side of the line is drawn with its own stress", async () => {
    const session = newSession()
    for (const c of bimetal) await ok(session, c)
    await solve(session)
    const results = session.snapshot().results
    const skin = results?.skin
    const field = results?.fields?.vonMises
    if (skin === null || skin === undefined || field === undefined) throw new Error("no fields")
    const floats = (id: string) =>
      new Float32Array(session.blob(id)?.data.slice().buffer ?? new ArrayBuffer(0))
    const positions = floats(skin.positions)
    const vonMises = floats(field.blob)
    // On the top face's line where the strips meet (y = 10, z = 5), away from the ends.
    const onLine: number[] = []
    for (let i = 0; i < skin.vertices; i++) {
      const [x = 0, y = 0, z = 0] = positions.subarray(3 * i, 3 * i + 3)
      if (Math.abs(y - 10) < 1e-3 && Math.abs(z - 5) < 1e-3 && x > 20 && x < 80)
        onLine.push(vonMises[i] ?? 0)
    }
    const steelSide = onLine.filter((s) => Math.abs(s / 148.15 - 1) < 0.05)
    const aluminiumSide = onLine.filter((s) => Math.abs(s / 51.85 - 1) < 0.05)
    expect(steelSide.length).toBeGreaterThan(0)
    expect(aluminiumSide.length).toBe(steelSide.length)
    expect(steelSide.length + aluminiumSide.length).toBe(onLine.length)
  })
})
