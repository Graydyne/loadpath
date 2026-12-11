import { describe, expect, it } from "vitest"
import { FACE_ID, example, fail, newSession, ok, solve, textsOf } from "./helpers.ts"

/*
 * Bolts through a real run (assemblies spec 08): a tee bolted to a base by two M8 bolts, the plates
 * 1 mm apart so the bolts carry everything. Each bolt takes half the pull, the connectors check
 * says every bolt passes on what it takes, each body balances with the bolts' forces, and the
 * plate stress at a head is a singularity of the simplified bolt, never the reported peak.
 */

const STEEL = { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3", yield: "250 MPa" }

const tee = [
  { cmd: "geometry.import", path: example("bolted-tee") },
  { cmd: "material.assign", custom: STEEL },
  { cmd: "mesh.set", size: "5 mm" },
  {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "plane", normal: "-X", near: [-60, 0, 5], count: 1 } },
  },
  {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "plane", normal: "+X", near: [60, 0, 5], count: 1 } },
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+Z", near: [0, 0, 61], count: 1 } },
    value: "10 kN",
    direction: "+Z",
  },
] as const

describe("a tee bolted to a base by two M8 bolts", () => {
  it("puts half the pull in each bolt, balanced, with its stress over the stress area", async () => {
    const session = newSession()
    for (const c of tee) await ok(session, c)
    await ok(session, { cmd: "connector.add", kind: "bolt", through: "hole1", size: "M8" })
    await ok(session, { cmd: "connector.add", kind: "bolt", through: "hole2", size: "M8" })
    const summary = await solve(session)
    const rows = summary.connectors ?? []
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      // Statics: 10 kN shared by two bolts symmetric about the pull.
      expect(Math.abs(row.axial - 5000) / 5000).toBeLessThan(0.005)
      expect(row.bolt?.inCompression).toBe(false)
      // σ = F / A_s = 5,000 / 36.6, plus what bending the symmetric joint leaves.
      expect(row.bolt?.stress).toBeGreaterThan(5000 / 36.6)
    }
    const carried = summary.quality.checks.find((c) => c.id === "connectors")
    expect(carried?.status, carried?.message).toBe("pass")
    const balance = summary.quality.checks.find((c) => c.id === "bodyBalance")
    expect(balance?.status, balance?.message).toBe("pass")
    expect(summary.verdict.notes.join(" ")).toMatch(/shank does not touch its hole/)
    for (const text of textsOf(summary)) expect(text).not.toMatch(FACE_ID)
  }, 180_000)

  it("refuses a bolt larger than its hole, in words", async () => {
    const session = newSession()
    for (const c of tee) await ok(session, c)
    const error = await fail(session, {
      cmd: "connector.add",
      kind: "bolt",
      through: "hole1",
      size: "M10",
    })
    expect(error.message).toMatch(/does not go through the 9 mm hole/)
  })

  it("refuses holes that do not line up, saying by how much", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("bolted-offset") })
    const error = await fail(session, {
      cmd: "connector.add",
      kind: "bolt",
      through: "hole1",
      size: "M8",
    })
    expect(error.code).toBe("HolesNotCoaxial")
    expect(error.message).toMatch(/do not line up: their axes are 0\.3 mm/)
  })

  it("refuses a hole through one part only", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    const error = await fail(session, {
      cmd: "connector.add",
      kind: "bolt",
      through: "hole1",
      size: "M5",
    })
    expect(error.message).toMatch(/a bolt joins two or more parts/)
  })

  it("refuses preloaded bolts across a gap: nothing pushes back, so the tee would move along them", async () => {
    const session = newSession()
    for (const c of tee) await ok(session, c)
    for (const hole of ["hole1", "hole2"])
      await ok(session, {
        cmd: "connector.add",
        kind: "bolt",
        through: hole,
        size: "M8",
        preload: "10 kN",
      })
    const summary = await solve(session)
    expect(summary.status).toBe("refused")
    const held = summary.quality.checks.find((c) => c.id === "rigidBody")
    expect(held?.message).toMatch(/slide along \(0, 0, 1\)/)
  }, 180_000)

  it("refuses a preload above the bolt's proof load, saying the bound", async () => {
    const session = newSession()
    for (const c of tee) await ok(session, c)
    const error = await fail(session, {
      cmd: "connector.add",
      kind: "bolt",
      through: "hole1",
      size: "M8",
      preload: "30 kN",
    })
    expect(error.message).toMatch(/30 kN is above the M8 8\.8 proof load of 21\.2 kN/)
  })
})
