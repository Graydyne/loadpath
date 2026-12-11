import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { importJob, runHelper } from "../src/helper.ts"
import { importGeometry } from "../src/index.ts"
import { ImportResponse } from "../src/schema.ts"

/*
 * Where the bodies of an assembly meet (assemblies spec 02): each corpus assembly's interfaces,
 * with the shape, the distance from the B-rep and the bodies, at the mesher's boundary.
 */

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
const step = (name: string) => join(EXAMPLES, `${name}.step`)
const created: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-interfaces-")
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const interfacesOf = async (name: string) => {
  const { index } = await Effect.runPromise(
    Effect.provide(importGeometry(step(name), workDir()), ToolsLive),
  )
  const names = new Map(index.bodies.map((b) => [b.id, b.name]))
  return {
    unchecked: index.unchecked,
    interfaces: index.interfaces.map(({ faces: _faces, bodies, ...rest }) => ({
      ...rest,
      between: bodies.map((b) => names.get(b)),
    })),
  }
}

describe("interfaces found on import", () => {
  it("one body has none", async () => {
    expect((await interfacesOf("cantilever")).interfaces).toEqual([])
  })

  it("touching blocks share a face: coincident, with its area", async () => {
    expect((await interfacesOf("split-bar")).interfaces).toEqual([
      { id: "i1", shape: "coincident", area: 100, between: ["Root half", "Tip half"] },
    ])
  })

  it("plates 0.1 mm apart are a parallel gap over the area they face", async () => {
    expect((await interfacesOf("gap-plates")).interfaces).toEqual([
      {
        id: "i1",
        shape: "parallelGap",
        area: 5000,
        distance: 0.1,
        between: ["Lower plate", "Upper plate"],
      },
    ])
  })

  it("offset plates face each other only over the area they share", async () => {
    const [i] = (await interfacesOf("tie-offset-plates")).interfaces
    expect(i).toMatchObject({ shape: "parallelGap", distance: 0.1 })
    // 100 x 32 mm in common, measured on pieces a fortieth of the face across.
    expect(Math.abs((i?.area ?? 0) / 3200 - 1)).toBeLessThan(0.03)
  })

  it("a shaft in bores with clearance is coaxial with the radial gap, and the cover touches", async () => {
    const { interfaces } = await interfacesOf("cover-housing")
    expect(interfaces.map((i) => [i.shape, i.between])).toEqual([
      ["coincident", ["Housing", "Cover"]],
      ["coaxial", ["Housing", "Shaft"]],
      ["coaxial", ["Cover", "Shaft"]],
    ])
    for (const i of interfaces.slice(1)) {
      expect(i).toMatchObject({
        radialGap: 0.03,
        axis: { origin: [0, 0, expect.any(Number)], direction: [0, 0, 1] },
      })
    }
  })

  it("a dowel larger than its hole overlaps by the interference, exactly from the radii", async () => {
    const [i] = (await interfacesOf("dowel-press")).interfaces
    expect(i).toMatchObject({ shape: "overlap", depth: 0.012, between: ["Block", "Dowel"] })
  })

  it("overlapping blocks are an overlap with its volume and no axis", async () => {
    const [i] = (await interfacesOf("overlap-blocks")).interfaces
    expect(i).toMatchObject({ shape: "overlap", volume: 1000 })
    expect(i).not.toHaveProperty("axis")
  })

  it("a quarter sphere on a quarter block touches at a point, on its curved face and the block's top only", async () => {
    // The symmetry planes all touch at the axis too, but no force crosses an edge or a plane from
    // behind; kept, they outranked the true point and the contact never closed.
    const { index } = await Effect.runPromise(
      Effect.provide(importGeometry(step("hertz-sphere"), workDir()), ToolsLive),
    )
    const [i] = index.interfaces
    const kinds = new Map(index.faces.map((f) => [f.id, f]))
    const sides = (i?.faces ?? [[], []]).map((side) => side.map((f) => kinds.get(f)))
    expect(i).toMatchObject({ shape: "point", distance: 0 })
    expect(sides.map((side) => side.map((f) => f?.kind))).toEqual([["plane"], ["sphere"]])
    expect(sides[0]?.[0]).toMatchObject({ normal: [0, 0, 1] })
  })

  it("a ball on a plate touches at a point", async () => {
    const [i] = (await interfacesOf("ball-on-plate")).interfaces
    expect(i).toMatchObject({ shape: "point", distance: 0, area: 0 })
  })

  it("past its time budget, detection says which pairs it did not check", async () => {
    const response = await Effect.runPromise(
      runHelper(
        importJob(0),
        { stepPath: step("gap-plates"), workDir: workDir(), interfaceBudgetS: -1 },
        ImportResponse,
      ).pipe(Effect.provide(ToolsLive)),
    )
    expect(response.index.interfaces).toEqual([])
    expect(response.index.unchecked).toEqual([["b1", "b2"]])
  })
})
