import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { describe, expect, it } from "vitest"
import { type BondStress, bondStress, withBondStress } from "../src/pipeline/bond-stress.ts"

/*
 * Whether a bond could be hiding a lower safety factor (assemblies spec 03): the stress within
 * three element sizes of a bond whose meshes do not line up, taken at twice what it reads.
 */

const SIZE = 1
const side = (from: number) => Array.from({ length: 25 }, (_, k) => from + k)
/** Two flat faces 0.1 mm apart, each a grid of 5 by 5 nodes, and a column of nodes above the second. */
const plates = (shift: number) => {
  const at: number[][] = []
  for (const [z, by] of [
    [0, 0],
    [0.1, shift],
  ] as const)
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) at.push([i + by, j, z])
  const column = Array.from({ length: 10 }, (_, k) => at.push([2, 2, 0.1 + k + 1]) - 1)
  const mesh = { nodes: Float64Array.from(at.flat()) } satisfies Pick<VolumeMesh, "nodes">
  return { mesh, sides: [side(0), side(25)] as const, column, count: at.length }
}

const judge = (
  shift: number,
  factors: (n: number, column: readonly number[]) => number,
  weakest = 34,
) => {
  const { mesh, sides, column, count } = plates(shift)
  const read = Float64Array.from({ length: count }, (_, n) => factors(n, column))
  return bondStress({
    mesh,
    sides,
    gap: 0.1,
    size: SIZE,
    trusted: new Uint8Array(count).fill(1),
    demand: read.map((f) => 1 / f),
    weakest: column[9] ?? weakest,
  })
}

describe("what a bond's stress can hide", () => {
  it("is nothing when the meshes line up", () => {
    expect(judge(0, () => 2)).toEqual({ kind: "linedUp" })
  })

  it("is a lower factor when twice the stress beside the bond would beat the one shown", () => {
    // 3 beside the bond, 2 far up the column: at half its true value the bond is at 1.5.
    const found = judge(0.4, (n, column) => (n === column[9] ? 2 : 3))
    expect(found.kind).toBe("couldHide")
    expect(found.kind === "couldHide" && found.demand).toBeCloseTo(1 / 1.5, 12)
  })

  it("is nothing that matters when even twice that stress stays below the part's", () => {
    expect(judge(0.4, (n, column) => (n === column[9] ? 2 : 5))).toEqual({ kind: "approximate" })
  })

  it("does not reach past three element sizes", () => {
    // The highest stress but the governing one is four sizes up.
    const found = judge(0.4, (n, column) => (n === column[9] ? 2 : n === column[3] ? 2.1 : 5))
    expect(found).toEqual({ kind: "approximate" })
  })

  it("says it beside the numbers it changes", () => {
    const pass = {
      id: "ties",
      status: "pass",
      message: "Every bonded face is connected.",
      value: 0,
    } as const
    const pair = ["the cover", "the housing"] as const
    const said = (stress: BondStress) =>
      withBondStress(pass, [{ between: pair, stress }], { quantity: "safetyFactor", value: 2.1 })
    expect(said({ kind: "couldHide", demand: 1 / 1.4 })).toMatchObject({
      status: "warn",
      message:
        "Stress beside the bond between the cover and the housing can read too low, because the two meshes don't line up. If it reads half its true value, the safety factor is 1.40, not 2.10. A finer mesh won't fix this. If the parts really touch in the design, close the gap in the CAD.",
    })
    expect(said({ kind: "approximate" })).toMatchObject({
      status: "pass",
      message:
        "Every bonded face is connected. Stress beside the bond is approximate, because the meshes don't line up, but not by enough to change the safety factor.",
    })
    expect(said({ kind: "linedUp" })).toEqual(pass)
  })
})
