import { type StaticSummary, type Vec3, decodeCommand } from "@loadpath/contracts"
import { Result } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { convergenceCheck } from "../src/pipeline/summary.ts"
import { FACE_ID, example, newSession, ok, solve } from "./helpers.ts"

/*
 * When the convergence check warns, its fix refines the mesh locally around the place it names,
 * not the whole part: a global "fine" mesh costs about 8× the elements.
 */

const spot = (region: string, at: Vec3, growthPct: number, localSize = 4) => ({
  region,
  at,
  growthPct,
  localSize,
})
const quiet = { largestError: null, averaging: null } as const

describe("the convergence fix, from the check's inputs", () => {
  it("refines a ball around the spot that changed most, and names that spot", () => {
    const check = convergenceCheck({
      ...quiet,
      peak: spot("the edge of the hole", [1, 2, 3], 4),
      unconverged: [
        spot("the inside corner", [10, 20, 30], 9, 4),
        spot("the edge of the slot", [-5, 0, 2.5], 14, 2),
      ],
      hotSpots: 3,
    })
    expect(check.status).toBe("warn")
    expect(check.fix).toEqual({
      cmd: "mesh.refine",
      around: { center: [-5, 0, 2.5], radius: "4 mm" },
      size: "1 mm",
    })
    expect(check.message).toMatch(/Refine the mesh at the edge of the slot/)
    expect(Result.isSuccess(decodeCommand(check.fix))).toBe(true)
  })

  it("refines around the trusted peak when only the peak moved", () => {
    const check = convergenceCheck({
      ...quiet,
      peak: spot("the edge of the upper hole", [15, 5, 45], 12, 3),
      unconverged: [],
      hotSpots: 2,
    })
    expect(check.status).toBe("warn")
    expect(check.fix).toEqual({
      cmd: "mesh.refine",
      around: { center: [15, 5, 45], radius: "6 mm" },
      size: "1.5 mm",
    })
    expect(check.message).toMatch(/Refine the mesh at the edge of the upper hole/)
  })

  it("suggests nothing when the check passes", () => {
    const check = convergenceCheck({
      ...quiet,
      peak: spot("the edge of the hole", [1, 2, 3], 3),
      unconverged: [],
      hotSpots: 1,
    })
    expect(check.status).toBe("pass")
    expect(check.fix).toBeUndefined()
  })
})

/** The hook on an 8 mm mesh: its trusted peak moves 11% when the hot spots are halved. */
const hookSession = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("hook") })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "hole1" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "50 N",
    direction: "-Z",
  })
  await ok(session, { cmd: "mesh.set", size: "8 mm" })
  return session
}
const convergenceOf = (s: StaticSummary) => s.quality.checks.find((c) => c.id === "convergence")

describe("running the convergence fix on a part that warns", () => {
  let before: StaticSummary
  let after: StaticSummary
  beforeAll(async () => {
    const session = await hookSession()
    before = await solve(session)
    const fix = convergenceOf(before)?.fix
    if (fix === undefined) throw new Error("the hook on an 8 mm mesh no longer warns")
    await ok(session, fix, { kind: "agent", name: "Claude" })
    after = await solve(session)
  }, 180_000)

  it("is a local refinement at the place the warning names, never a global mesh", () => {
    const check = convergenceOf(before)
    expect(check?.status).toBe("warn")
    expect(check?.fix).toMatchObject({ cmd: "mesh.refine", around: {} })
    expect(check?.message).not.toMatch(FACE_ID)
    const governing = before.peaks.governing
    expect(check?.message).toContain(`Refine the mesh at ${governing?.region}`)
  })

  it("adds far fewer elements than a whole-part fine mesh would", () => {
    expect(after.mesh.elements).toBeLessThan(before.mesh.elements * 2)
  })

  it("removes the warning or shrinks it", () => {
    const was = Math.abs(convergenceOf(before)?.value ?? NaN)
    const now = convergenceOf(after)
    expect(now?.status === "pass" || Math.abs(now?.value ?? Infinity) < was).toBe(true)
  })
})
