import type { CylindricalFeature, Feature } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { deriveFeatures } from "../src"

const isHole = (f: Feature): f is CylindricalFeature => f.kind === "hole"
import { bracket, halfCylinderZ, plane } from "./fixtures"

const byName = (fs: ReturnType<typeof deriveFeatures>) =>
  Object.fromEntries(fs.map((f) => [f.name, [...f.faces].toSorted()]))

const summary = (features: ReturnType<typeof deriveFeatures>) =>
  features.map((f) => [f.name, [...f.faces]])

describe("deriveFeatures", () => {
  it("groups coaxial half-cylinders into holes named by position", () => {
    const holes = deriveFeatures(bracket()).filter(isHole)
    expect(holes.map((h) => ({ name: h.name, faces: h.faces, diameter: h.diameter }))).toEqual([
      { name: "hole1", faces: ["f9", "f10"], diameter: 6.6 },
      { name: "hole2", faces: ["f11", "f12"], diameter: 6.6 },
    ])
    const origin = holes[0]?.axis.origin ?? [0, 0, 0]
    expect(origin[0]).toBeCloseTo(35)
    expect(origin[1]).toBeCloseTo(12)
    expect(origin[2]).toBeCloseTo(2.5)
  })

  it("names the extreme planar faces and groups planar faces by normal", () => {
    const names = Object.fromEntries(summary(deriveFeatures(bracket())))
    expect(names["face.top"]).toEqual(["f8"])
    expect(names["face.bottom"]).toEqual(["f1"])
    expect(names["face.+X"]).toEqual(["f3"])
    expect(names["face.-X"]).toEqual(["f6"])
    expect(names["face.+Y"]).toEqual(["f5"])
    expect(names["face.-Y"]).toEqual(["f4"])
    expect(names["faces.+Z"]).toEqual(["f2", "f8"])
  })

  it("is deterministic regardless of face order in the index", () => {
    const index = bracket()
    const shuffled = { ...index, faces: [...index.faces].toReversed() }
    expect(byName(deriveFeatures(shuffled))).toEqual(byName(deriveFeatures(index)))
  })

  it("does not mistake a concave fillet (a quarter cylinder) for a hole", () => {
    const fillet = {
      ...halfCylinderZ("q1", [10, 10], 2, 0, 20, 1, true),
      area: (Math.PI / 2) * 2 * 20,
      bbox: { min: [10, 10, 0] as const, max: [12, 12, 20] as const },
    }
    const index = { ...bracket(), faces: [...bracket().faces, fillet] }
    expect(deriveFeatures(index).filter((f) => f.kind === "hole")).toHaveLength(2)
  })

  it("keeps holes of different radius on the same axis apart (counterbore)", () => {
    const index = {
      ...bracket(),
      faces: [
        plane("p1", [0, 0, 1], [0, 0, 10], 100, [-5, -5, 10], [5, 5, 10]),
        halfCylinderZ("a1", [0, 0], 2, 0, 5, 1, true),
        halfCylinderZ("a2", [0, 0], 2, 0, 5, -1, true),
        halfCylinderZ("b1", [0, 0], 4, 5, 10, 1, true),
        halfCylinderZ("b2", [0, 0], 4, 5, 10, -1, true),
      ],
    }
    expect(
      deriveFeatures(index)
        .filter(isHole)
        .map((h) => h.diameter),
    ).toEqual([4, 8])
  })

  it("names convex cylinders bosses", () => {
    const index = {
      ...bracket(),
      faces: [
        ...bracket().faces,
        halfCylinderZ("s1", [50, 20], 4, 5, 15, 1, false),
        halfCylinderZ("s2", [50, 20], 4, 5, 15, -1, false),
      ],
    }
    const bosses = deriveFeatures(index).filter((f) => f.kind === "boss")
    expect(summary(bosses)).toEqual([["boss1", ["s1", "s2"]]])
  })
})
