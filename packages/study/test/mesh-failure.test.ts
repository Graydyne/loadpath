import { type FaceId, type ImportReport, FaceIdSchema } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { loadGeometry, meshFailureDetails, meshFailureSentence } from "../src"
import { bracket } from "./fixtures"

/*
 * A meshing failure in words: the faces the mesher named, each by its place (and the import
 * report's word for a face it flagged); when the mesher named none, the report's likely culprits.
 */

const FACE_ID = /\b[fe]\d+\b/

const report = (sliver: FaceId): ImportReport => ({
  closed: true,
  repairs: [],
  issues: [{ kind: "sliver-face", face: sliver, width: 0.01, area: 0.2 }],
  counts: { "sliver-face": 1 },
  limits: { tinyEdge: 0.1, sliverWidth: 0.05, gap: 0.01 },
  joined: [],
})

describe("meshFailureDetails", () => {
  const index = bracket()
  const [first, second] = index.faces.map((f) => f.id)
  if (first === undefined || second === undefined) throw new Error("fixture has no faces")

  it("names the mesher's faces by place, with the import report's word, never by id", () => {
    const geometry = loadGeometry({ ...index, report: report(first) })
    const details = meshFailureDetails(geometry, [first], "log text")
    expect(details).toMatchObject({ faces: [first], likely: false, log: "log text" })
    expect(details?.places[0]).toContain("(a sliver face in the import report)")
    const sentence = details === null ? "" : meshFailureSentence(details)
    expect(sentence).toMatch(/^Gmsh could not mesh /)
    expect(sentence).not.toMatch(FACE_ID)
  })

  it("falls back to the import report's defects as the likely place", () => {
    const geometry = loadGeometry({ ...index, report: report(second) })
    const details = meshFailureDetails(geometry, [], undefined)
    expect(details).toMatchObject({ faces: [second], likely: true })
    expect(details === null ? "" : meshFailureSentence(details)).toContain("most likely")
  })

  it("names nothing when neither the mesher nor the report does", () => {
    expect(meshFailureDetails(loadGeometry(index), [], undefined)).toBeNull()
    // A face the geometry does not have is no place at all.
    expect(
      meshFailureDetails(loadGeometry(index), [FaceIdSchema.make("f9999")], undefined),
    ).toBeNull()
  })
})
