import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { type GeometryIndex, SelectorSchema, decodeOrError } from "@loadpath/contracts"
import { importGeometry } from "@loadpath/mesher-gmsh"
import { Effect, Result, Struct } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  type LoadedGeometry,
  type Study,
  faceName,
  faceNamed,
  loadGeometry,
  resolveSelector,
} from "../src"
import { applyAll, withGeometry } from "./helpers"
import { ToolsLive } from "@loadpath/tools"

/*
 * CadQuery-style selector strings resolved against real imported parts (the example L-bracket and
 * hook, and benchmark parts). Expected faces are written as people would name them: hole names
 * and @loadpath/study place words, so a table row reads as the selector's meaning.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")
const PARTS = {
  "l-bracket": "examples/l-bracket.step",
  hook: "examples/hook.step",
  "plate-hole-kt": "benchmarks/cases/plate-hole-kt/part.step",
  "thick-sphere": "benchmarks/cases/thick-sphere/part.step",
  "code-aster-sslv04": "benchmarks/cases/code-aster-sslv04/part.step",
  "ccx-beam-shear": "benchmarks/cases/ccx-beam-shear/part.step",
} as const
type Part = keyof typeof PARTS

const indexes = new Map<Part, GeometryIndex>()
const geometries = new Map<Part, LoadedGeometry>()
const scratch = tempDir("loadpath-cq-")

beforeAll(async () => {
  for (const part of Struct.keys(PARTS)) {
    const path = PARTS[part]
    const raw = await Effect.runPromise(
      Effect.provide(importGeometry(join(ROOT, path), join(scratch, part)), ToolsLive),
    )
    const index: GeometryIndex = {
      source: { kind: "step", path, sha256: "test", units: "mm" },
      bodies: raw.index.bodies,
      faces: raw.index.faces,
      edges: raw.index.edges,
      interfaces: raw.index.interfaces,
    }
    indexes.set(part, index)
    geometries.set(part, loadGeometry(index))
  }
}, 120_000)
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const geometryOf = (part: Part): LoadedGeometry => {
  const g = geometries.get(part)
  if (g === undefined) throw new Error(`${part} was not imported`)
  return g
}

const resolve = (part: Part, query: unknown) => {
  const selector = decodeOrError(
    SelectorSchema,
    { query },
    { what: "selector", code: "SelectorInvalid" },
  )
  if (Result.isFailure(selector)) throw new Error(selector.failure.message)
  return resolveSelector(selector.success, { geometry: geometryOf(part), selections: [] })
}

/** What a selector picks, in words: hole names and place words, sorted. */
const picked = (part: Part, query: unknown): readonly string[] => {
  const r = resolve(part, query)
  if (Result.isFailure(r)) throw new Error(`${part} ${JSON.stringify(query)}: ${r.failure.message}`)
  const g = geometryOf(part)
  return r.success
    .map((m) => (faceNamed(g, m.label) === undefined ? m.label : faceName(g.places, m.faces[0].id)))
    .toSorted()
}

const facesOf = (part: Part, query: unknown): readonly string[] => {
  const r = resolve(part, query)
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success.flatMap((m) => m.faces.map((f) => f.id)).toSorted()
}

const BRACKET_SIDES = [
  "the +X side of the part",
  "the +Y end of the base",
  "the inner face of the wall",
  "the outer face of the wall",
  "the −X side of the part",
].toSorted()

describe("CadQuery selector strings on real parts", () => {
  it.each<[Part, string, readonly string[]]>([
    // L-bracket: base plate (top at z = 5), wall along X at y 0..5 rising to z = 30,
    // hole1 and hole3 vertical through the base, hole2 horizontal through the wall.
    ["l-bracket", ">Z", ["the top of the wall"]],
    ["l-bracket", "<Z", ["the underside of the base"]],
    ["l-bracket", ">Z[-2]", ["the top of the base"]],
    ["l-bracket", ">Z[0]", ["the underside of the base"]],
    ["l-bracket", "<Z[0]", ["the top of the wall"]],
    ["l-bracket", "<Z[-1]", ["the underside of the base"]],
    ["l-bracket", "+Z", ["the top of the base", "the top of the wall"]],
    ["l-bracket", "-Z", ["the underside of the base"]],
    [
      "l-bracket",
      "|Z",
      ["hole1", "hole3", "the top of the base", "the top of the wall", "the underside of the base"],
    ],
    [
      "l-bracket",
      "|Z and %PLANE",
      ["the top of the base", "the top of the wall", "the underside of the base"],
    ],
    ["l-bracket", "%CYLINDER", ["hole1", "hole2", "hole3"]],
    ["l-bracket", "%CYLINDER and |Z", ["hole1", "hole3"]],
    ["l-bracket", "%CYLINDER and #Z", ["hole2"]],
    ["l-bracket", "#Z and %PLANE", BRACKET_SIDES],
    ["l-bracket", "%PLANE and not (+Z or -Z)", BRACKET_SIDES],
    ["l-bracket", ">Y", ["the +Y end of the base"]],
    ["l-bracket", "<Y", ["the outer face of the wall"]],
    ["l-bracket", "(>X or <X) and %PLANE", ["the +X side of the part", "the −X side of the part"]],
    ["l-bracket", "(%CYLINDER and |Z) or >Z[-2]", ["hole1", "hole3", "the top of the base"]],
    ["l-bracket", "not %PLANE", ["hole1", "hole2", "hole3"]],
    // Hook: back plate along X (the −Y wall), arm on a base, screw holes along Y.
    ["hook", ">Z", ["the top of the −Y wall"]],
    ["hook", ">Z[-2]", ["the top of the +Y wall"]],
    ["hook", "%CYLINDER and |Y", ["hole1", "hole2"]],
    [
      "hook",
      "%CYLINDER and |X",
      [
        "the R3 mm fillet where the +Y wall meets the base",
        "the R3 mm fillet where the base meets the −Y wall",
      ],
    ],
    // Benchmarks.
    ["plate-hole-kt", ">Z", ["the top of the plate"]],
    ["plate-hole-kt", "%CYLINDER", ["the R10 mm fillet at (6.366, 6.366, 1.25) mm"]],
    [
      "plate-hole-kt",
      "#Z and %PLANE",
      [
        "the +X end of the plate",
        "the +Y end of the plate",
        "the −X end of the plate",
        "the −Y end of the plate",
      ],
    ],
    [
      "thick-sphere",
      "%SPHERE",
      ["the curved face at (25, 25, 25) mm", "the curved face at (50, 50, 50) mm"],
    ],
    [
      "thick-sphere",
      "not %SPHERE",
      ["the bottom of the part", "the −X side of the part", "the −Y side of the part"],
    ],
    [
      "code-aster-sslv04",
      "%CYLINDER and |Z",
      [
        "the R100 mm fillet at (63.66, 63.66, 10) mm",
        "the R200 mm rounded edge at (127.3, 127.3, 10) mm",
      ],
    ],
    ["code-aster-sslv04", "<X", ["the −X end of the plate"]],
    ["ccx-beam-shear", ">Z", ["the top of the part"]],
    ["ccx-beam-shear", "<Z", ["the bottom of the part"]],
    ["ccx-beam-shear", "|X", ["the +X side of the part", "the −X side of the part"]],
    [
      "ccx-beam-shear",
      "#Z",
      [
        "the +X side of the part",
        "the +Y side of the part",
        "the −X side of the part",
        "the −Y side of the part",
      ],
    ],
  ])("%s %s", (part, query, expected) => {
    expect(picked(part, query)).toEqual(expected.toSorted())
  })

  it.each<[Part, string, unknown]>([
    ["l-bracket", "%CYLINDER and |Z", { kind: "cylinder", normal: "+Z" }],
    ["l-bracket", "+Z", { kind: "plane", normal: "+Z" }],
    ["hook", "%CYLINDER and |Y", { kind: "hole" }],
    ["ccx-beam-shear", ">Z", "face.top"],
  ])("%s: %s picks the same faces as %j", (part, query, equivalent) => {
    const other =
      typeof equivalent === "string"
        ? (() => {
            const g = geometryOf(part)
            return g.features.find((f) => f.name === equivalent)?.faces.toSorted() ?? []
          })()
        : facesOf(part, equivalent)
    expect(facesOf(part, query)).toEqual(other)
  })
})

const unresolved = (part: Part, query: string) => {
  const r = resolve(part, query)
  if (Result.isSuccess(r)) throw new Error(`${query} resolved`)
  expect(r.failure._tag).toBe("SelectorUnresolved")
  return r.failure
}

describe("CadQuery selector strings that resolve to nothing", () => {
  it("names the levels when an index is out of range", () => {
    const e = unresolved("l-bracket", ">Z[3]")
    expect(e.message).toContain("3 levels (z = 0, 5, 30 mm, in that order)")
    expect(e.fix).toContain("from -3 to 2")
  })

  it("says how many faces each term matched when the combination is empty", () => {
    const e = unresolved("l-bracket", "%CONE or (%CYLINDER and |X)")
    expect(e.message).toContain(
      '"%CONE" matches 0 faces, "%CYLINDER" matches 3 faces, "|X" matches 2 faces',
    )
  })
})

describe("history sentences for selector strings", () => {
  const FACE_ID = /\bf\d+\b/

  it("say what the string matched in place words, never face ids", () => {
    const index = indexes.get("l-bracket")
    if (index === undefined) throw new Error("no l-bracket")
    const study: Study = applyAll(withGeometry(index), [
      { cmd: "selection.name", name: "base.top", target: { query: ">Z[-2]" } },
      { cmd: "selection.name", name: "holes.mount", target: { query: "%CYLINDER and |Z" } },
      { cmd: "support.add", kind: "fixed", target: { query: "%CYLINDER and |Z" } },
      {
        cmd: "load.add",
        kind: "force",
        target: { query: ">Z[-2]" },
        value: "200 N",
        direction: "-Z",
      },
    ])
    const sentences = study.history.map((h) => h.sentence)
    expect(sentences).toEqual([
      "Imported geometry bracket.step",
      "Named a set of faces: the top of the base",
      "Named a set of faces: the left hole in the base and the right hole in the base",
      "Added fixed support on the left hole in the base and the right hole in the base",
      "Added force 200 N on the top of the base, −Z",
    ])
    for (const s of sentences) expect(s).not.toMatch(FACE_ID)
  })
})
