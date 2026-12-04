import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { mesh } from "../src/index.ts"

// An explicit size must give the same mesh, run after run and change after change: the singularity
// re-solve, result caching and every benchmark's reference mesh rely on it. These counts are pinned
// so that any change to sizing (fields, curvature floors, size callbacks, optimizers) shows up here
// and is made on purpose. If one moves, find out why before updating it.

const created: string[] = []
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")

const PINNED = [
  // The 100 x 10 x 10 bar of the axial-bar and cantilever benchmarks.
  { part: "cantilever", size: 2.5, elements: 4356, nodes: 7708 },
  // A plate with a hole: curvature sizing round the hole.
  { part: "plate-with-hole", size: 5, elements: 7058, nodes: 14005 },
] as const

/** Gmsh is deterministic; the tolerance only lets a rebuild of the same Gmsh round differently. */
const TOLERANCE = 0.01

describe("a mesh at an explicit size", () => {
  for (const pinned of PINNED)
    it(`${pinned.part} at ${pinned.size} mm has the pinned element and node counts`, async () => {
      const workDir = mkdtempSync(join(tmpdir(), "loadpath-explicit-size-"))
      created.push(workDir)
      const { quality } = await Effect.runPromise(
        mesh({
          stepPath: join(EXAMPLES, `${pinned.part}.step`),
          workDir,
          globalSize: pinned.size,
          refinements: [],
          order: 2,
        }).pipe(Effect.timeout("120 seconds"), Effect.provide(ToolsLive)),
      )
      expect(Math.abs(quality.elements / pinned.elements - 1)).toBeLessThanOrEqual(TOLERANCE)
      expect(Math.abs(quality.nodes / pinned.nodes - 1)).toBeLessThanOrEqual(TOLERANCE)
    })
})
