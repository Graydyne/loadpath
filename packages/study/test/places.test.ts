import {
  type EdgeInfo,
  type FaceId,
  type FaceInfo,
  FaceIdSchema,
  EdgeIdSchema,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import {
  cornerName,
  edgeName,
  faceName,
  faceNameNear,
  facesPlace,
  featureHandles,
  loadGeometry,
} from "../src"
import { featureWords } from "../src/feature-words"
import { bracket, bracketWithLooseBlock, twoWallFrame } from "./fixtures"

const FACE_ID = /\bf\d+\b/
const geometry = loadGeometry(bracket())
const places = geometry.places
const name = (id: string) => faceName(places, FaceIdSchema.make(id))
const edge = (a: string, b: string, sharpConcave = false): EdgeInfo => ({
  id: EdgeIdSchema.make("e1"),
  faces: [FaceIdSchema.make(a), FaceIdSchema.make(b)],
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
    // A hole by where it is, not by its handle: "hole1" is for commands.
    expect(name("f9")).toBe("the bore of the front hole in the base")
  })

  it("names inside corners after the plates they join and hole edges after the hole", () => {
    expect(edgeName(places, edge("f2", "f7", true))).toBe(
      "the inside corner between the base and the wall",
    )
    expect(edgeName(places, edge("f9", "f2"))).toBe(
      "the edge of the front hole on the top of the base",
    )
    expect(edgeName(places, edge("f3", "f2"))).toBe(
      "the edge between the +X end of the base and the top of the base",
    )
  })

  it("names a fillet after the plates it blends, and edges along it after the fillet", () => {
    const fillet: FaceInfo = {
      id: FaceIdSchema.make("f20"),
      kind: "cylinder",
      area: 40 * Math.PI * 2.5,
      centroid: [6.5, 20, 6.5],
      axis: { origin: [10, 0, 10], direction: [0, 1, 0] },
      radius: 5,
      concave: true,
      bbox: { min: [5, 0, 5], max: [10, 40, 10] },
      adjacent: ["f2", "f7"].map((id) => FaceIdSchema.make(id)),
      fingerprint: "fillet",
    }
    const index = bracket()
    const g = loadGeometry({ ...index, faces: [...index.faces, fillet] })
    expect(faceName(g.places, fillet.id)).toBe("the R5 mm fillet where the base meets the wall")
    expect(edgeName(g.places, edge("f20", "f7"))).toBe(
      "the R5 mm fillet where the base meets the wall",
    )
  })

  it("names a corner by the faces that meet there, the part's sides last", () => {
    expect(
      cornerName(
        places,
        ["f4", "f8", "f6"].map((id) => FaceIdSchema.make(id)),
      ),
    ).toBe(
      "the corner where the top of the wall, the outer face of the wall and the −Y side of the part meet",
    )
  })

  it("says which hole a point on a face is next to", () => {
    expect(faceNameNear(places, FaceIdSchema.make("f2"), [35, 17, 5], 1)).toBe(
      "the top of the base, next to the front hole",
    )
    expect(faceNameNear(places, FaceIdSchema.make("f2"), [55, 35, 5], 1)).toBe(
      "the top of the base",
    )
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

  // Two walls on one side were both "the +X wall", so a verdict read "the inside corner between
  // the +X wall and the +X wall" (PROBLEMS.md P8). Every plate has its own name.
  it("gives two walls on the same side different names, by where they are", () => {
    const g = loadGeometry(twoWallFrame())
    const n = (id: string) => faceName(g.places, FaceIdSchema.make(id))
    expect(n("f3")).toBe("the inner face of the +X wall at x = 62.5 mm")
    expect(n("f6")).toBe("the outer face of the +X wall at x = 92.5 mm")
    expect(edgeName(g.places, edge("f9", "f5", true))).toBe(
      "the inside corner between the base and the +X wall at x = 92.5 mm",
    )
  })

  it("never names a place after the same thing twice", () => {
    const repeated = /between (.+) and \1(\W|$)/
    for (const index of [twoWallFrame(), bracket(), bracketWithLooseBlock()]) {
      const g = loadGeometry(index)
      for (const a of index.faces)
        for (const b of index.faces) {
          if (a.id === b.id) continue
          for (const sharp of [true, false]) {
            const words = edgeName(g.places, edge(a.id, b.id, sharp))
            expect(words, `${a.id}/${b.id}`).not.toMatch(repeated)
          }
          expect(cornerName(g.places, [a.id, b.id]), `${a.id}/${b.id}`).not.toMatch(
            /where (.+) and \1 meet/,
          )
        }
    }
  })
})

const say = (...ids: string[]) =>
  facesPlace(
    places,
    ids.map((id) => FaceIdSchema.make(id)),
  )

// Dry run 4: the cursor said "adding a fixture on faces.-Z" and "showing you hole1". One
// function says any set of faces in the namer's words, holes included.
describe("facesPlace", () => {
  it("says a face, or a few, by their places", () => {
    expect(say("f1")).toBe("the underside of the base")
    expect(say("f2", "f8")).toBe("the top of the base and the top of the wall")
    expect(say("f1", "f2", "f3", "f8")).toBe(
      "the underside of the base, the top of the base and 2 more faces",
    )
  })
  it("says a hole plainly, by where it is in its plate", () => {
    expect(say("f9", "f10")).toBe("the front hole in the base")
    expect(say("f11")).toBe("the back hole in the base")
    const one = loadGeometry(bracket({ holes: [[35, 20]] })).places
    expect(
      facesPlace(
        one,
        ["f9", "f10"].map((id) => FaceIdSchema.make(id)),
      ),
    ).toBe("the hole in the base")
  })
  it("never shows a feature name, selector or face id", () => {
    const all = geometry.index.faces.map((f) => f.id)
    for (const f of geometry.features) {
      const text = facesPlace(places, f.faces)
      expect(text, f.name).not.toMatch(/hole\d|boss\d|faces?\.|\bf\d+\b/)
    }
    expect(facesPlace(places, all)).not.toMatch(/hole\d|faces?\.|\bf\d+\b/)
  })
})

/** A vertical hole named `handle` at x. */
const cyl = (handle: string, x: number) => ({
  kind: "hole" as const,
  name: handle,
  faces: [FaceIdSchema.make(handle)] as [FaceId],
  radius: 3,
  diameter: 6,
  axis: { origin: [x, 0, 0] as const, direction: [0, 0, 1] as const },
  length: 5,
  area: 1,
  centroid: [x, 0, 0] as const,
})

// Agent text names a feature by its words and its handle (packages/text withHandles); every way
// the namer says a feature must lead back to exactly one handle.
describe("feature handles", () => {
  it("list every way the namer says each hole, with its handle", () => {
    const g = geometry.index
    const handles = featureHandles({
      faces: g.faces,
      features: geometry.features,
      bbox: { min: [0, 0, 0], max: [60, 40, 50] },
      sha256: "bracket",
    })
    expect(handles).toContainEqual({
      handle: "hole1",
      words: ["the front hole in the base", "the front hole"],
    })
  })

  it("never give two features the same words", () => {
    const holes = [cyl("hole1", 0), cyl("hole2", 10), cyl("hole3", 0), cyl("hole4", 10)]
    const words = featureWords(holes, (f) => (f.name < "hole3" ? "base" : "wall"))
    const all = [...words.values()].flatMap((w) => [w.full, w.short])
    const owners = new Map<string, Set<string>>()
    for (const [handle, w] of words)
      for (const s of [w.full, w.short]) owners.set(s, (owners.get(s) ?? new Set()).add(handle))
    expect(all.length).toBeGreaterThan(0)
    for (const [s, handles] of owners) expect(handles.size, s).toBe(1)
  })
})
