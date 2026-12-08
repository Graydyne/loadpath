import { type CylindricalFeature, type Feature, type Vec3, FaceIdSchema } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { suggestTargets, type TargetContext } from "../src"

const hole = (name: string, diameter: number, centroid: Vec3): CylindricalFeature => ({
  kind: "hole",
  name,
  faces: [FaceIdSchema.make(`${name}-a`), FaceIdSchema.make(`${name}-b`)],
  radius: diameter / 2,
  diameter,
  axis: { origin: centroid, direction: [0, 0, 1] },
  length: 5,
  area: 50,
  centroid,
})

// Two small bolt holes at the wall end, a larger hole mid-span and one at the far end.
const MOUNT_A = hole("hole1", 6.6, [0, 10, 40])
const MOUNT_B = hole("hole2", 6.6, [0, 50, 40])
const MIDDLE = hole("hole3", 10, [40, 30, 0])
const FAR = hole("hole4", 10, [90, 30, 0])
const FEATURES: readonly Feature[] = [MOUNT_A, MOUNT_B, MIDDLE, FAR]

const ctx = (o: Partial<TargetContext> = {}): TargetContext => ({
  features: FEATURES,
  selections: [],
  supported: [],
  ...o,
})

describe("suggestTargets for a support", () => {
  it("fixes every member of a named mount set", () => {
    const selections = [
      { name: "bolts", members: [{ faces: MOUNT_A.faces }, { faces: MOUNT_B.faces }] },
    ]
    expect(suggestTargets("support", ctx({ selections }))).toEqual(["bolts[*]"])
  })

  it("names a one-member mount set itself", () => {
    const selections = [{ name: "holes.mount", members: [{ faces: MOUNT_A.faces }] }]
    expect(suggestTargets("support", ctx({ selections }))).toEqual(["holes.mount"])
  })

  it("fixes the smallest holes when no set names the mounts", () => {
    expect(suggestTargets("support", ctx())).toEqual(["hole1", "hole2"])
  })

  it("suggests nothing for a part without holes", () => {
    expect(suggestTargets("support", ctx({ features: [] }))).toEqual([])
  })
})

describe("suggestTargets for a load", () => {
  it("picks the hole farthest from the supports", () => {
    expect(
      suggestTargets("load", ctx({ supported: [...MOUNT_A.faces, ...MOUNT_B.faces] })),
    ).toEqual(["hole4"])
  })

  it("follows the supports actually placed, not the suggestion", () => {
    expect(suggestTargets("load", ctx({ supported: [...FAR.faces] }))).toEqual(["hole1"])
  })

  it("without supports, measures from where the advisor would fix the part", () => {
    expect(suggestTargets("load", ctx())).toEqual(["hole4"])
  })

  it("suggests nothing when every hole is held", () => {
    expect(suggestTargets("load", ctx({ features: [MOUNT_A, MOUNT_B] }))).toEqual([])
  })
})
