import type { EdgeId, EdgeInfo, FaceId, FaceInfo } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { cornerName, edgeName, faceName, faceNameNear, loadGeometry } from "../src"
import { bracket, bracketWithLooseBlock } from "./fixtures"

const FACE_ID = /\bf\d+\b/
const geometry = loadGeometry(bracket())
const places = geometry.places
const name = (id: string) => faceName(places, id as FaceId)
const edge = (a: string, b: string, sharpConcave = false): EdgeInfo => ({
  id: "e1" as EdgeId,
  faces: [a as FaceId, b as FaceId],
  length: 40,
  dihedralDeg: sharpConcave ? 270 : 90,
  sharpConcave,
})

describe("place names", () => {
  it("names the faces of a bracket by their role in its base and wall", () => {
    expect(name("f2")).toBe("the top of the base")
    expect(name("f1")).toBe("the underside of the base")
    expect(name("f7")).toBe("the inner face of the wall")
    expect(name("f6")).toBe("the outer face of the wall")
    expect(name("f8")).toBe("the top of the wall")
    expect(name("f3")).toBe("the +X end of the base")
    expect(name("f4")).toBe("the −Y side of the part")
    expect(name("f9")).toBe("the bore of hole1")
  })

  it("names inside corners after the plates they join and hole edges after the hole", () => {
    expect(edgeName(places, edge("f2", "f7", true))).toBe(
      "the inside corner between the base and the wall",
    )
    expect(edgeName(places, edge("f9", "f2"))).toBe("the edge of hole1 on the top of the base")
    expect(edgeName(places, edge("f3", "f2"))).toBe(
      "the edge between the +X end of the base and the top of the base",
    )
  })

  it("names a fillet after the plates it blends, and edges along it after the fillet", () => {
    const fillet: FaceInfo = {
      id: "f20" as FaceId,
      kind: "cylinder",
      area: 40 * Math.PI * 2.5,
      centroid: [6.5, 20, 6.5],
      axis: { origin: [10, 0, 10], direction: [0, 1, 0] },
      radius: 5,
      concave: true,
      bbox: { min: [5, 0, 5], max: [10, 40, 10] },
      adjacent: ["f2", "f7"] as FaceId[],
      fingerprint: "fillet",
    }
    const index = bracket()
    const g = loadGeometry({ ...index, faces: [...index.faces, fillet] })
    expect(faceName(g.places, fillet.id)).toBe("the R5 mm fillet between the base and the wall")
    expect(edgeName(g.places, edge("f20", "f7"))).toBe(
      "the R5 mm fillet between the base and the wall",
    )
  })

  it("names a corner by the faces that meet there, the part's sides last", () => {
    expect(cornerName(places, ["f4", "f8", "f6"] as FaceId[])).toBe(
      "the corner where the top of the wall, the outer face of the wall and the −Y side of the part meet",
    )
  })

  it("says which hole a point on a face is next to", () => {
    expect(faceNameNear(places, "f2" as FaceId, [35, 17, 5], 1)).toBe(
      "the top of the base, next to hole1",
    )
    expect(faceNameNear(places, "f2" as FaceId, [55, 35, 5], 1)).toBe("the top of the base")
  })

  it("never spells a face id, whatever the numbering or the part", () => {
    for (const index of [
      bracket({ idOffset: 40 }),
      bracketWithLooseBlock(),
      bracket({ thickness: 30 }),
    ]) {
      const g = loadGeometry(index)
      for (const face of index.faces) {
        expect(faceName(g.places, face.id), face.id).not.toMatch(FACE_ID)
        for (const other of face.adjacent) {
          for (const sharp of [true, false]) {
            const words = edgeName(g.places, edge(face.id, other, sharp))
            expect(words, `${face.id}/${other}`).not.toMatch(FACE_ID)
          }
        }
      }
    }
  })
})
