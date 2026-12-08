import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { SelectorSchema, decodeOrError, FaceIdSchema } from "@loadpath/contracts"
import { importGeometry } from "@loadpath/mesher-gmsh"
import { Effect, Result } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type LoadedGeometry, drawnFaces, faceName, loadGeometry, resolveSelector } from "../src"
import { expectFailure } from "./helpers"
import { ToolsLive } from "@loadpath/tools"

/*
 * `near` with `count` must not pick arbitrarily between faces that are equally close. NAFEMS LE1
 * is an elliptical membrane: [3250, 0, 25] lies on the edge where its -Y face (y = 0) meets the
 * curved outer face, so both are 0 mm away.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")
const ON_EDGE = [3250, 0, 25] as const
const scratch = tempDir("loadpath-near-")
const parts = new Map<string, LoadedGeometry>()

const load = async (path: string): Promise<void> => {
  const raw = await Effect.runPromise(
    Effect.provide(importGeometry(join(ROOT, path), join(scratch, path)), ToolsLive),
  )
  const source = { kind: "step", path, sha256: "test", units: "mm" } as const
  parts.set(path, loadGeometry({ source, ...raw.index }, drawnFaces(raw.tessellation)))
}
const part = (path: string): LoadedGeometry => {
  const geometry = parts.get(path)
  if (geometry === undefined) throw new Error(`${path} was not imported`)
  return geometry
}
const membrane = () => part("benchmarks/cases/nafems-le1/part.step")
const bracket = () => part("examples/l-bracket.step")
const bsplineHole = () => part("packages/mesher-gmsh/test/fixtures/bspline-hole.step")

beforeAll(async () => {
  await load("benchmarks/cases/nafems-le1/part.step")
  await load("examples/l-bracket.step")
  await load("packages/mesher-gmsh/test/fixtures/bspline-hole.step")
}, 120_000)
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const resolve = (geometry: LoadedGeometry, query: unknown) => {
  const selector = decodeOrError(
    SelectorSchema,
    { query },
    { what: "selector", code: "SelectorInvalid" },
  )
  if (Result.isFailure(selector)) throw new Error(selector.failure.message)
  return resolveSelector(selector.success, { geometry, selections: [] })
}
const faces = (geometry: LoadedGeometry, query: unknown) => {
  const r = resolve(geometry, query)
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success.flatMap((m) => m.faces.map((f) => geometry.faces.get(FaceIdSchema.make(f.id))))
}

describe("near queries", () => {
  it("refuses when count would cut between equally close faces, naming them in words", () => {
    const error = expectFailure(resolve(membrane(), { kind: "face", near: ON_EDGE, count: 1 }))
    expect(error._tag).toBe("SelectorUnresolved")
    const tied = faces(membrane(), { kind: "face", near: ON_EDGE, count: 2 })
    expect(tied.map((f) => f?.kind ?? "none").toSorted()).toEqual(["other", "plane"])
    for (const face of tied) {
      if (face === undefined) throw new Error("a tied face is missing")
      expect(error.message).toContain(faceName(membrane().places, face.id))
    }
    expect(error.message).not.toMatch(/\bf\d+\b/)
    expect(error.fix).toContain('"count": 2')
    expect(error.fix).toMatch(/point/)
  })

  it("answers when a filter or a larger count settles the tie", () => {
    expect(faces(membrane(), { kind: "face", near: ON_EDGE, count: 2 })).toHaveLength(2)
    const [plane] = faces(membrane(), { kind: "plane", near: ON_EDGE, count: 1 })
    expect(plane?.kind === "plane" && plane.normal).toEqual([0, -1, 0])
  })

  it("measures a face by its surface, so a point beside a hole is on the face, not a tie", () => {
    // On the top of the base, 0.29 mm outside the edge of the hole at (15, 25): inside the
    // hole's bounding box, but only the top face passes through the point.
    const [face] = faces(bracket(), { kind: "face", near: [17.5, 27.5, 5], count: 1 })
    expect(face?.kind === "plane" && face.normal).toEqual([0, 0, 1])
  })

  it("measures a freeform face by its surface, not its bounding box", () => {
    // Inside the membrane, on its top: the curved outer face's box holds the whole part, so by
    // box it was 0 mm away too and the query refused as a tie.
    const top = membrane().index.faces.find((f) => f.kind === "plane" && f.normal[2] > 0.5)
    if (top === undefined) throw new Error("no top face")
    const [face] = faces(membrane(), {
      kind: "face",
      near: [2500, 1000, top.centroid[2]],
      count: 1,
    })
    expect(face?.id).toBe(top.id)
  })

  it("finds a hole written as a B-spline face", () => {
    // Much exported CAD (SimJEB bracket 379) writes bolt holes as B-spline faces; they were
    // "bspline" faces, never holes, and a point on one was 0 mm from its neighbours by their boxes.
    const [face] = faces(bsplineHole(), { kind: "face", near: [25, 15, 2], count: 1 })
    expect(face?.kind === "cylinder" && face.radius).toBeCloseTo(5, 2)
    const holes = faces(bsplineHole(), { kind: "hole" })
    expect(holes.map((f) => f?.id)).toEqual([face?.id])
  })
})
