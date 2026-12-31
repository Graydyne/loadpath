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
/** The safety factor read at `at`, which moved by `growthPct` between the meshes. */
const reported = (region: string, at: Vec3, growthPct: number, localSize = 4) => ({
  region,
  at,
  localSize,
  quantity: "safetyFactor" as const,
  before: 2,
  after: 2 * (1 + growthPct / 100),
  refined: true,
})

describe("the convergence fix, from the check's inputs", () => {
  it("refines a ball around the spot that changed most, and names that spot", () => {
    const check = convergenceCheck({
      ...quiet,
      reported: reported("the edge of the hole", [1, 2, 3], 4),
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

  it("fails, saying the result depends on the mesh, when the reported number moved", () => {
    const check = convergenceCheck({
      ...quiet,
      reported: reported("the edge of the upper hole", [15, 5, 45], 12, 3),
      unconverged: [],
      hotSpots: 2,
    })
    expect(check.status).toBe("fail")
    expect(check.message).toMatch(
      /^The safety factor depends on the mesh: it went from 2.00 to 2.24 \(\+12%\)/,
    )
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
      reported: reported("the edge of the hole", [1, 2, 3], 3),
      unconverged: [],
      hotSpots: 1,
    })
    expect(check.status).toBe("pass")
    expect(check.fix).toBeUndefined()
  })

  it("warns, not passes, when the refined mesh was not finer where the number is read", () => {
    const check = convergenceCheck({
      ...quiet,
      reported: { ...reported("the edge of the hole", [1, 2, 3], 1), refined: false },
      unconverged: [],
      hotSpots: 1,
    })
    expect(check.status).toBe("warn")
    expect(check.message).toMatch(/was not checked where it is read/)
    expect(check.fix).toMatchObject({ cmd: "mesh.refine", around: { center: [1, 2, 3] } })
  })

  it("warns when hot spots existed but the peak could not be compared", () => {
    const check = convergenceCheck({ ...quiet, reported: null, unconverged: [], hotSpots: 2 })
    expect(check.status).toBe("warn")
  })
})

/**
 * The hook on a 16 mm mesh: its convergence check fails on every platform (the safety factor moves
 * by 12.5% on macOS arm64 and 13.3% on Linux x64, against a limit of 10%). At 8 mm it moved by 10.5%
 * on macOS and 7.1% on Linux, so there it warned on one only.
 */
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
  await ok(session, { cmd: "mesh.set", size: "16 mm" })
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
    if (fix === undefined) throw new Error("the hook on a 16 mm mesh no longer warns")
    await ok(session, fix, { kind: "agent", name: "Claude" })
    after = await solve(session)
  }, 180_000)

  it("is a local refinement at the place the warning names, never a global mesh", () => {
    const check = convergenceOf(before)
    expect(check?.status).not.toBe("pass")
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
