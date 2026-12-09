import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { Schema } from "effect"
import {
  type FaceId,
  type FaceInfo,
  type GeometryIndex,
  GeometryIndexSchema,
} from "@loadpath/contracts"
import { createSession } from "@loadpath/server"
import { DEFAULT_BRACKET, STEP_INDEX, buildBracket, meshBracket } from "../src/client/mock/bracket"

/*
 * The demo's sample part is the example STEP file: its face data is the file's import, checked in
 * as a fixture (`vitest -u` rewrites it from the file), and the demo's procedural mesh of it must
 * cover the same faces in the same places.
 */

const STEP = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")
const FIXTURE = "../src/client/mock/l-bracket.index.json"

/** The real import of examples/l-bracket.step, as the server's mesher indexes it. */
async function importStep(): Promise<GeometryIndex> {
  const workDir = tempDir("loadpath-bracket-")
  copyFileSync(STEP, join(workDir, "l-bracket.step"))
  const session = createSession({ workDir, scratchDir: join(workDir, ".scratch") })
  const r = await session.execute(
    { cmd: "geometry.import", path: "l-bracket.step" },
    { kind: "human", name: "fixture" },
  )
  if (!r.ok) throw new Error(r.error.message)
  const g = session.snapshot().geometry
  if (g.status !== "loaded") throw new Error("not loaded")
  const faces = g.faces.map((f) => f.id)
  return Schema.decodeUnknownSync(GeometryIndexSchema)({
    source: { kind: "step", path: g.path, sha256: g.sha256, units: "mm" },
    bodies: g.bodies.map((b) => ({
      id: b.id,
      handle: b.handle,
      name: b.name,
      volume: b.volume,
      bbox: b.bbox,
      centroid: b.centroid,
      faces,
    })),
    faces: g.faces,
    edges: g.edges,
    interfaces: [],
    ...(g.importReport === undefined ? {} : { report: g.importReport }),
  })
}

const byId = (faces: readonly FaceInfo[]) => new Map(faces.map((f) => [f.id, f]))
const edgeKey = (faces: readonly FaceId[]) => faces.toSorted().join("-")

describe("the demo's sample bracket", () => {
  it("is the example STEP file's import, kept as a fixture", async () => {
    const index = await importStep()
    await expect(`${JSON.stringify(index, null, 2)}\n`).toMatchFileSnapshot(FIXTURE)
  }, 60_000)

  it("opens with the file's face data", () => {
    expect(buildBracket(DEFAULT_BRACKET, 2).index).toBe(STEP_INDEX)
  })

  it("meshes the file's faces where the file has them", () => {
    const procedural = meshBracket(DEFAULT_BRACKET, 2).index
    const real = byId(STEP_INDEX.faces)
    expect(procedural.faces.map((f) => f.id).toSorted()).toEqual([...real.keys()].toSorted())
    for (const mine of procedural.faces) {
      const theirs = real.get(mine.id)
      if (theirs === undefined) throw new Error(`no ${mine.id}`)
      expect(mine.kind, mine.id).toBe(theirs.kind)
      // Hole walls are meshed as polygons, so their areas fall a little short of the circle's.
      expect(Math.abs(mine.area / theirs.area - 1), mine.id).toBeLessThan(0.01)
      mine.centroid.forEach((c, k) => expect(c, mine.id).toBeCloseTo(theirs.centroid[k] ?? 0, 1))
      expect(mine.adjacent.toSorted(), mine.id).toEqual(theirs.adjacent.toSorted())
      if (mine.kind === "cylinder" && theirs.kind === "cylinder") {
        expect(mine.radius, mine.id).toBe(theirs.radius)
        expect(mine.axis.direction, mine.id).toEqual(theirs.axis.direction)
      }
      if (mine.kind === "plane" && theirs.kind === "plane")
        expect(mine.normal, mine.id).toEqual(theirs.normal)
    }
    expect(procedural.edges.map((e) => edgeKey(e.faces)).toSorted()).toEqual(
      STEP_INDEX.edges.map((e) => edgeKey(e.faces)).toSorted(),
    )
    expect(procedural.bodies[0]?.volume).toBeCloseTo(STEP_INDEX.bodies[0]?.volume ?? 0, 0)
  })
})
