import { join } from "node:path"
import type { GeometryQueryResult } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { newSession, ok } from "./helpers.ts"

/*
 * A session measures `near` to a freeform face by the triangles it draws the face with, not by the
 * face's bounding box: on SimJEB bracket 379 (all B-spline faces) a point on a bolt hole was 0 mm
 * from four faces by their boxes.
 */

const MEMBRANE = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "benchmarks",
  "cases",
  "nafems-le1",
  "part.step",
)

describe("geometry.query near a point", () => {
  it("picks the face the point is on, though a curved face's box holds it too", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: MEMBRANE })
    const snap = session.snapshot()
    if (snap.geometry.status !== "loaded") throw new Error("no geometry")
    const top = snap.geometry.faces.find((f) => f.kind === "plane" && f.normal[2] > 0.5)
    if (top === undefined) throw new Error("no top face")
    const near = [2500, 1000, top.centroid[2]]
    const queried = (
      await ok(session, { cmd: "geometry.query", query: { kind: "face", near, count: 1 } })
    ).value as GeometryQueryResult
    expect(queried.matches.map((m) => m.faces)).toEqual([[top.id]])
  })
})
