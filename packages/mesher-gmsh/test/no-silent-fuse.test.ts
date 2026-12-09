import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { importGeometry, mesh } from "../src/index.ts"

/*
 * Guard for the bug class "overlapping bodies fused without a word" (assemblies README, bug 1):
 * OpenCASCADE's fragment turns two overlapping boxes into three volumes, the overlap shared by
 * both, which then mesh as one bonded part. Import must keep each body whole and say they overlap.
 */

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
const created: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-fuse-")
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const OVERLAP = join(EXAMPLES, "overlap-blocks.step")

describe("overlapping bodies", () => {
  it("are imported as the two bodies of the file, with their overlap measured", async () => {
    const { index } = await Effect.runPromise(
      Effect.provide(importGeometry(OVERLAP, workDir()), ToolsLive),
    )
    // Fused, the file would read as three volumes (5 + 10 + 5 thousand mm³), the middle one shared.
    expect(index.bodies.map((b) => b.volume)).toEqual([4000, 4000])
    expect(index.interfaces).toMatchObject([
      { bodies: ["b1", "b2"], shape: "overlap", volume: 1000 },
    ])
  })

  it("mesh as two bodies that share no face", async () => {
    const { mesh: m } = await Effect.runPromise(
      Effect.provide(
        mesh({ stepPath: OVERLAP, workDir: workDir(), globalSize: 4, refinements: [], order: 2 }),
        ToolsLive,
      ),
    )
    expect(m.bodies.ids).toEqual(["b1", "b2"])
    expect(m.bodies.interfaceSides).toEqual({})
  })
})
