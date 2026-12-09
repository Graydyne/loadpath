import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { importGeometry, mesh } from "../src/index.ts"

/*
 * Bodies at the mesher's boundary (assemblies spec 01): names and handles on import, one body per
 * element, both sides of a face two bodies share, and no interface in the skin.
 */

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
const step = (name: string) => join(EXAMPLES, `${name}.step`)
const created: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-bodies-")
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe("bodies", () => {
  it("names each body from the STEP file and gives it a handle by size", async () => {
    const { index } = await run(
      Effect.provide(importGeometry(step("bimetal-bar"), workDir()), ToolsLive),
    )
    expect(index.bodies.map((b) => [b.name, b.handle, b.centroid])).toEqual([
      ["Steel strip", "body1", [50, 5, 2.5]],
      ["Aluminium strip", "body2", [50, 15, 2.5]],
    ])
    expect(index.interfaces.map((i) => i.shape)).toEqual(["coincident"])
  })

  it("leaves a name OpenCASCADE made up out", async () => {
    const { index } = await run(
      Effect.provide(importGeometry(step("stacked-blocks"), workDir()), ToolsLive),
    )
    expect(index.bodies.map((b) => [b.name, b.handle])).toEqual([
      [null, "body1"],
      [null, "body2"],
    ])
  })

  it("meshes two touching bodies with one shared face, both sides of it, and no interface in the skin", async () => {
    const { mesh: m } = await run(
      Effect.provide(
        mesh({
          stepPath: step("bimetal-bar"),
          workDir: workDir(),
          globalSize: 4,
          refinements: [],
          order: 2,
        }),
        ToolsLive,
      ),
    )
    expect(m.bodies.ids).toEqual(["b1", "b2"])
    const elementCount = m.elements.length / 10
    expect(m.bodies.elementBody).toHaveLength(elementCount)
    const counts = [0, 0]
    for (const b of m.bodies.elementBody) counts[b] = (counts[b] ?? 0) + 1
    expect(counts.every((c) => c > 0)).toBe(true)

    const shared = Object.values(m.bodies.interfaceSides)
    expect(shared).toHaveLength(1)
    const sides = shared[0] ?? {}
    expect(Object.keys(sides).toSorted()).toEqual(["b1", "b2"])
    // Each side's element faces belong to elements of that side's body.
    for (const [body, pairs] of Object.entries(sides)) {
      const index = m.bodies.ids.findIndex((id) => id === body)
      expect(pairs.length).toBeGreaterThan(0)
      expect(pairs.every(([e]) => m.bodies.elementBody[e] === index)).toBe(true)
    }
    // No skin triangle lies on the interface plane y = 10.
    const tris = m.surfaceTriangles
    for (let t = 0; t < tris.length / 6; t++) {
      const ys = [0, 1, 2].map((k) => m.nodes[3 * (tris[6 * t + k] ?? 0) + 1] ?? 0)
      expect(ys.every((y) => Math.abs(y - 10) < 1e-9)).toBe(false)
    }
  })

  it("writes a single-body part's mesh.bin as it always did", async () => {
    const dir = workDir()
    const { mesh: m } = await run(
      Effect.provide(
        mesh({
          stepPath: step("cantilever"),
          workDir: dir,
          globalSize: 5,
          refinements: [],
          order: 2,
        }),
        ToolsLive,
      ),
    )
    expect(m.bodies.ids).toHaveLength(1)
    expect(m.bodies.interfaceSides).toEqual({})
    expect(m.bodies.elementBody.every((b) => b === 0)).toBe(true)
    // The file holds the six arrays it always held and nothing after them (checked against
    // main's helper on 2026-12-08: the same sha256 for this mesh).
    const nodes = m.nodes.length
    const faceNodes = Object.values(m.faceNodeSets).reduce((n, s) => n + s.length, 0)
    const pairs = Object.values(m.faceElementFaces).reduce((n, s) => n + s.length, 0)
    const bytes =
      8 * nodes + 4 * m.elements.length + 4 * m.surfaceTriangles.length + 4 * faceNodes + 8 * pairs
    expect(readFileSync(join(dir, "mesh.bin")).length).toBe(bytes + 4 * (m.elements.length / 10))
  })
})
