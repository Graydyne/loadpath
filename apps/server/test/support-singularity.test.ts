import { join } from "node:path"
import type { StaticSummary, Vec3 } from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import { FACE_ID, newSession, ok, refinesAtSingularities, solve, textsOf } from "./helpers.ts"

/*
 * Two ways the singularity check misled (test/fixtures/make_fixtures.py builds both parts).
 *
 * A plate bolted through two chamfered bores, the bores fixed, bent by a load at its far end. Its
 * peak sits where a bore's rigid hold meets the free chamfer: unbounded in a linear model, so it
 * grows on every refinement. The check read one such bore +9.7% "converged" and the verdict was
 * read off it; following "refine the mesh here" could never settle it.
 *
 * A tab on a base with R15 mm fillets, the base held by its top face on one side of the tab. The
 * hold's edge runs along the foot of the fillet and is singular, but the check named the fillet
 * as the singularity, and read the hold's growth as the fillet's ("not converged at the fillet,
 * refine it"). A smooth fillet is not singular: its peak stays in the verdict.
 */

const FIXTURES = join(import.meta.dirname, "fixtures")

/** The plate's thickness: a bore's exclusion distance is 0.4 of it. */
const PLATE_THICK = 8
const BORE = { x: 15, ys: [-10, 10], radius: 5, rims: [1, 7] } as const

/** Distance from `p` to the nearest rim of a bore (where the bore meets its chamfers). */
const toBoreRim = ([x, y, z]: Vec3): number =>
  Math.min(
    ...BORE.ys.flatMap((by) =>
      BORE.rims.map((rz) => Math.hypot(Math.hypot(x - BORE.x, y - by) - BORE.radius, z - rz)),
    ),
  )

const solvePlate = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: join(FIXTURES, "bored-plate.step") })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.+X",
    value: "300 N",
    direction: "-Z",
  })
  return solve(session)
}
const solveTab = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: join(FIXTURES, "filleted-tab.step") })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "plane", normal: "+Z", near: [10, 20, 10], count: 1 } },
  })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "2000 N",
    direction: "+X",
  })
  return solve(session)
}

let plate: StaticSummary
let tab: StaticSummary

beforeAll(async () => {
  ;[plate, tab] = await Promise.all([solvePlate(), solveTab()])
}, 600_000)

describe("a peak on the edge of a fixed bore", () => {
  it("is a support singularity, whatever its growth on one refinement", () => {
    const held = plate.singularities.filter((s) => /rigid hold meets the free surface/.test(s.why))
    expect(held.length, JSON.stringify(plate.singularities)).toBeGreaterThan(0)
    for (const s of held) {
      expect(s.region).toMatch(/^the edge of the fixed support on the (front|back) hole/)
      expect(s.why).toMatch(/set by how the part is held, not by the part/)
      expect(s.why).toMatch(/refining won't settle it/)
    }
  })

  it("gives the modelling change as the fix, never a refinement", () => {
    for (const s of plate.singularities) {
      expect(s.advice).toMatch(/mating face/)
      expect(s.advice).toMatch(/read the stress away from the hold/)
      expect(s.advice).not.toMatch(/refine/i)
      expect(s.fix?.cmd).not.toBe("mesh.refine")
    }
    expect(refinesAtSingularities(plate, 0.4 * PLATE_THICK)).toEqual([])
  })

  it("keeps the verdict 0.4 t clear of every fixed bore's edge", () => {
    const weakest = plate.peaks.governing
    expect(weakest).not.toBeNull()
    expect(toBoreRim(weakest?.at ?? [0, 0, 0])).toBeGreaterThanOrEqual(0.4 * PLATE_THICK - 0.05)
  })

  it("says in the check which kind of place it left out", () => {
    const check = plate.quality.checks.find((c) => c.id === "singularity")
    expect(check?.message).toMatch(/the edge of the fixed support on the (front|back) hole/)
    expect(textsOf(plate).filter((t) => FACE_ID.test(t))).toEqual([])
  })
})

describe("an R15 mm fillet beside a fixed hold", () => {
  it("is never named as a singularity: the hold's edge is", () => {
    for (const s of tab.singularities) expect(s.region).not.toMatch(/fillet/)
    const held = tab.singularities.find((s) => /rigid hold/.test(s.why))
    expect(held?.region, JSON.stringify(tab.singularities)).toMatch(
      /^the edge of the fixed support on /,
    )
  })

  it("keeps the fillet's peak in the verdict", () => {
    expect(tab.peaks.governing?.region).toMatch(/R15 mm fillet/)
    expect(tab.peaks.vonMises.trusted).toBe(true)
  })

  it("does not read the hold's growth as the fillet's", () => {
    const convergence = tab.quality.checks.find((c) => c.id === "convergence")
    expect(convergence?.message).not.toMatch(/not converged at [^.]*fillet/)
    expect(refinesAtSingularities(tab, 4)).toEqual([])
  })
})
