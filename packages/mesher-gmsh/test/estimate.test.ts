import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  type MeasuredPart,
  type MeshSizing,
  type Refinement,
  estimateMesh,
  meshLimits,
  meshTooLarge,
} from "../src/index.ts"
import { FaceIdSchema } from "@loadpath/contracts"

/*
 * The mesh estimate decides whether a mesh is refused before Gmsh starts, so it must stay close to
 * what Gmsh makes: within 1.35x of the elements on every calibration run, and its memory at or
 * above the measured peak (an estimate below the peak lets a run start that its cap then kills).
 * mesh-memory.json holds the mesh helper's runs on the benchmark parts and the examples, measured
 * as its method says; re-measure and update it when the mesher changes how it sizes.
 */

const Point = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const MeasurementSchema = Schema.Struct({
  label: Schema.String,
  volume: Schema.Finite,
  area: Schema.Finite,
  bbox: Schema.Struct({ min: Point, max: Point }),
  globalSize: Schema.Finite,
  refinements: Schema.Array(
    Schema.Union([
      Schema.Struct({ by: Schema.Literal("faces"), size: Schema.Finite, area: Schema.Finite }),
      Schema.Struct({
        by: Schema.Literal("around"),
        size: Schema.Finite,
        around: Schema.Struct({ center: Point, radius: Schema.Finite }),
      }),
    ]),
  ),
  elements: Schema.Finite,
  peakFootprintBytes: Schema.Finite,
})
type Measurement = typeof MeasurementSchema.Type

const { measurements } = Schema.decodeUnknownSync(
  Schema.Struct({ measurements: Schema.Array(MeasurementSchema) }),
)(JSON.parse(readFileSync(join(import.meta.dirname, "mesh-memory.json"), "utf8")))

const REFINED = FaceIdSchema.make("f1")
const REST = FaceIdSchema.make("f2")

/** The part as the estimate sees it: refined faces as one face, the rest as another. */
const asPart = (m: Measurement): { part: MeasuredPart; sizing: MeshSizing } => {
  const refinedArea = m.refinements.reduce((a, r) => a + (r.by === "faces" ? r.area : 0), 0)
  return {
    part: {
      bodies: [{ volume: m.volume, bbox: m.bbox }],
      faces: [
        { id: REFINED, area: refinedArea },
        { id: REST, area: m.area - refinedArea },
      ],
    },
    sizing: {
      globalSize: m.globalSize,
      refinements: m.refinements.map((r): Refinement =>
        r.by === "faces"
          ? { by: "faces", faces: [REFINED], size: r.size }
          : { by: "around", around: r.around, size: r.size },
      ),
    },
  }
}

const label = (m: Measurement) =>
  `${m.label} at ${m.globalSize} mm${m.refinements.length > 0 ? ", refined" : ""}: ${m.elements} elements`

describe("estimateMesh against measured meshes", () => {
  it.each(measurements.map((m) => [label(m), m] as const))(
    "is within 1.35x of the elements and at or above the peak memory: %s",
    (_, m) => {
      const { part, sizing } = asPart(m)
      const estimate = estimateMesh(part, sizing)
      const ratio = estimate.elements / m.elements
      expect(ratio).toBeGreaterThan(1 / 1.35)
      expect(ratio).toBeLessThan(1.35)
      expect(estimate.bytes / m.peakFootprintBytes).toBeGreaterThanOrEqual(1)
      expect(estimate.bytes / m.peakFootprintBytes).toBeLessThan(2.5)
    },
  )
})

/** The l-bracket example (78 mm across) as the import measures it. */
const bracket: MeasuredPart = {
  bodies: [{ volume: 18_917, bbox: { min: [0, 0, 0], max: [60, 40, 30] } }],
  faces: [{ id: FaceIdSchema.make("f1"), area: 9147 }],
}

describe("meshTooLarge", () => {
  it("passes the automatic size of a part", () => {
    expect(meshTooLarge(bracket, { globalSize: 2, refinements: [] }, 8e9)).toBeNull()
  })

  it("refuses a size far below the part's, saying the elements, the memory and a size that fits", () => {
    // 0.05 mm on a 78 mm bracket: some 700 million elements, about a terabyte.
    const error = meshTooLarge(bracket, { globalSize: 0.05, refinements: [] }, 16e9)
    expect(error?.code).toBe("MeshTooLarge")
    expect(error?.message).toMatch(
      /about [\d.]+ (million|billion) elements and need about [\d.]+ GB of memory/,
    )
    expect(error?.message).toContain("16 GB")
    const suggested = Number(/about ([\d.]+) mm/.exec(error?.fix ?? "")?.[1])
    expect(meshTooLarge(bracket, { globalSize: suggested, refinements: [] }, 16e9)).toBeNull()
    expect(error?.fix).toMatch(/refine locally/)
  })

  it("counts a refinement: a fine ball fills the part however coarse the global size", () => {
    const ball: Refinement = {
      by: "around",
      around: { center: [0, 0, 0], radius: 1000 },
      size: 0.05,
    }
    const error = meshTooLarge(bracket, { globalSize: 5, refinements: [ball] }, 16e9)
    expect(error?.code).toBe("MeshTooLarge")
    expect(error?.fix).toMatch(/fewer or larger local refinements/)
  })
})

describe("meshLimits", () => {
  const estimate = { elements: 100_000, nodes: 160_000, bytes: 200e6 }

  it("caps a run at three times its estimate, at least 2 GB, never above the machine's cap", () => {
    expect(meshLimits(estimate, 18e9).memoryLimitBytes).toBe(2e9)
    expect(meshLimits({ ...estimate, bytes: 3e9 }, 18e9).memoryLimitBytes).toBe(9e9)
    expect(meshLimits({ ...estimate, bytes: 9e9 }, 18e9).memoryLimitBytes).toBe(18e9)
    expect(meshLimits(null, 18e9).memoryLimitBytes).toBe(18e9)
  })

  it("lets the helper make as many elements as its memory cap holds", () => {
    const limits = meshLimits(estimate, 18e9)
    expect(limits.maxElements).toBeGreaterThan(3 * estimate.elements)
    expect(limits.maxElements).toBeLessThan(2e9 / 1000)
  })
})
