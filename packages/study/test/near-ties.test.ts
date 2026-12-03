import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type FaceId, SelectorSchema, decodeOrError } from "@loadpath/contracts"
import { importGeometry } from "@loadpath/mesher-gmsh"
import { Effect, Result } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type LoadedGeometry, faceName, loadGeometry, resolveSelector } from "../src"
import { expectFailure } from "./helpers"

/*
 * `near` with `count` must not pick arbitrarily between faces that are equally close. NAFEMS LE1
 * is an elliptical membrane: [3250, 0, 25] lies on the edge where its -Y face (y = 0) meets the
 * curved outer face, so both are 0 mm away.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")
const ON_EDGE = [3250, 0, 25] as const
const scratch = mkdtempSync(join(tmpdir(), "loadpath-near-"))
const parts = new Map<string, LoadedGeometry>()

const load = async (path: string): Promise<void> => {
  const raw = await Effect.runPromise(importGeometry(join(ROOT, path), join(scratch, path)))
  const source = { kind: "step", path, sha256: "test", units: "mm" } as const
  parts.set(path, loadGeometry({ source, ...raw.index }))
}
const part = (path: string): LoadedGeometry => {
  const geometry = parts.get(path)
  if (geometry === undefined) throw new Error(`${path} was not imported`)
  return geometry
}
const membrane = () => part("benchmarks/cases/nafems-le1/part.step")
const bracket = () => part("examples/l-bracket.step")

beforeAll(async () => {
  await load("benchmarks/cases/nafems-le1/part.step")
  await load("examples/l-bracket.step")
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
  return r.success.flatMap((m) => m.faces.map((f) => geometry.faces.get(f.id as FaceId)))
}

describe("near queries", () => {
  it("refuses when count would cut between equally close faces, naming them in words", () => {
    const error = expectFailure(resolve(membrane(), { kind: "face", near: ON_EDGE, count: 1 }))
    expect(error.code).toBe("SelectorUnresolved")
    const tied = faces(membrane(), { kind: "face", near: ON_EDGE, count: 2 })
    expect(tied.map((f) => f?.kind).toSorted()).toEqual(["other", "plane"])
    for (const face of tied)
      expect(error.message).toContain(faceName(membrane().places, face?.id as FaceId))
    expect(error.message).not.toMatch(/\bf\d+\b/)
    expect(error.fix).toContain('"count": 2')
    expect(error.fix).toMatch(/point/)
  })

  it("answers when a filter or a larger count settles the tie", () => {
    expect(faces(membrane(), { kind: "face", near: ON_EDGE, count: 2 })).toHaveLength(2)
    const [plane] = faces(membrane(), { kind: "plane", near: ON_EDGE, count: 1 })
    expect(plane?.normal).toEqual([0, -1, 0])
  })

  it("measures a face by its surface, so a point beside a hole is on the face, not a tie", () => {
    // On the top of the base, 0.29 mm outside the edge of the hole at (15, 25): inside the
    // hole's bounding box, but only the top face passes through the point.
    const [face] = faces(bracket(), { kind: "face", near: [17.5, 27.5, 5], count: 1 })
    expect(face?.normal).toEqual([0, 0, 1])
  })
})
