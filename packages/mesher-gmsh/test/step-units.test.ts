import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { LengthUnit } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { importGeometry, mesh } from "../src/index.ts"

/*
 * Spec 51 G2 and the geometry.import `units` fix: the unit a STEP file declares is read from its
 * unit entity, and `units` reads the file's lengths in another unit (Gmsh's OCCScaling). A 10 mm
 * cube (fixtures/cube.step, written in mm) is rewritten declaring metres and inches.
 */

const DEADLINE = "120 seconds"
const dir = tempDir("loadpath-step-units-")
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const MM_UNIT = "SI_UNIT(.MILLI.,.METRE.)"
const cube = readFileSync(join(import.meta.dirname, "fixtures", "cube.step"), "latin1")

/** The cube's file with its length unit entity rewritten. */
const declaring = (name: string, rewrite: (text: string) => string): string => {
  const path = join(dir, `${name}.step`)
  writeFileSync(path, rewrite(cube), "latin1")
  return path
}

const files = {
  mm: join(import.meta.dirname, "fixtures", "cube.step"),
  m: declaring("cube-m", (t) => t.replace(MM_UNIT, "SI_UNIT($,.METRE.)")),
  in: declaring("cube-in", (t) =>
    t
      .replace(
        `( LENGTH_UNIT() NAMED_UNIT(*) ${MM_UNIT} )`,
        "( CONVERSION_BASED_UNIT('INCH',#90001) LENGTH_UNIT() NAMED_UNIT(#90002) )",
      )
      .replace(
        /ENDSEC;\s*END-ISO-10303-21;/,
        [
          "#90001 = LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#90003);",
          "#90002 = DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.);",
          `#90003 = ( LENGTH_UNIT() NAMED_UNIT(*) ${MM_UNIT} );`,
          "ENDSEC;",
          "END-ISO-10303-21;",
        ].join("\n"),
      ),
  ),
}

const load = (path: string, units?: LengthUnit) =>
  Effect.runPromise(
    importGeometry(path, mkdtempSync(join(dir, "import-")), units).pipe(
      Effect.timeout(DEADLINE),
      Effect.provide(ToolsLive),
    ),
  )

/** The cube's edge, mm, as read: the largest extent of its one body. */
const edge = (index: Awaited<ReturnType<typeof load>>["index"]): number => {
  const [body] = index.bodies
  if (body === undefined) throw new Error("no body")
  return Math.max(...body.bbox.max.map((hi, i) => hi - (body.bbox.min[i] ?? 0)))
}

describe("the length unit a STEP file declares", () => {
  it.each([
    ["mm", 10],
    ["m", 10_000],
    ["in", 254],
  ] as const)(
    "is read from a file in %s, whose lengths OpenCASCADE converts to mm",
    async (unit, mm) => {
      const { index } = await load(files[unit])
      expect(index.declaredUnit).toBe(unit)
      expect(edge(index)).toBeCloseTo(mm, 3)
    },
  )
})

describe("geometry.import units", () => {
  it.each([
    ["m", "mm", 10],
    ["in", "mm", 10],
    ["mm", "in", 254],
    ["mm", "cm", 100],
  ] as const)("reads a file declaring %s as %s, whatever it says", async (declared, units, mm) => {
    const { index } = await load(files[declared], units)
    expect(index.declaredUnit).toBe(declared)
    expect(edge(index)).toBeCloseTo(mm, 3)
  })

  it("gives the same faces in the same places as the file read in its own unit", async () => {
    const own = await load(files.mm)
    const read = await load(files.m, "mm")
    expect(read.index.faces.map((f) => [f.id, f.centroid])).toEqual(
      own.index.faces.map((f) => [f.id, f.centroid]),
    )
  })

  it("meshes the file in the unit it was read in", async () => {
    const meshed = await Effect.runPromise(
      mesh({
        stepPath: files.m,
        units: "mm",
        workDir: mkdtempSync(join(dir, "mesh-")),
        globalSize: 5,
        refinements: [],
        order: 2,
      }).pipe(Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
    )
    const nodes = meshed.mesh.nodes
    const largest = nodes.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    expect(largest).toBeCloseTo(10, 6)
  })
})
