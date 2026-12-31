import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { ToolsLive, nodeLookup } from "@loadpath/tools"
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

type Counts = { readonly elements: number; readonly nodes: number }

/**
 * Each platform's own counts, all from Gmsh 4.15.2 with OpenCASCADE 8.0.2 (packaging/env/dev.yml).
 * Gmsh places points a little differently on x86-64 and arm64, so the same part at the same size
 * has up to 1.7% more elements on one than the other; the answers read off the two meshes differ no
 * more than those off two neighbouring mesh sizes on one platform.
 */
const PINNED: readonly {
  readonly part: string
  readonly size: number
  readonly counts: Readonly<Record<string, Counts>>
}[] = [
  // The 100 x 10 x 10 bar of the axial-bar and cantilever benchmarks.
  {
    part: "cantilever",
    size: 2.5,
    counts: {
      "darwin-arm64": { elements: 4356, nodes: 7708 },
      "linux-x64": { elements: 4342, nodes: 7678 },
    },
  },
  // A plate with a hole: curvature sizing round the hole.
  {
    part: "plate-with-hole",
    size: 5,
    counts: {
      "darwin-arm64": { elements: 7058, nodes: 14005 },
      "linux-x64": { elements: 7180, nodes: 14171 },
    },
  },
]
const PLATFORM = `${nodeLookup().os.name}-${process.arch}`

/** Gmsh is deterministic; the tolerance only lets a rebuild of the same Gmsh round differently. */
const TOLERANCE = 0.01

describe("a mesh at an explicit size", () => {
  for (const pinned of PINNED)
    it(`${pinned.part} at ${pinned.size} mm has the pinned element and node counts`, async () => {
      const counts = pinned.counts[PLATFORM]
      if (counts === undefined) throw new Error(`No counts are recorded for ${PLATFORM}.`)
      const workDir = tempDir("loadpath-explicit-size-")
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
      expect(Math.abs(quality.elements / counts.elements - 1)).toBeLessThanOrEqual(TOLERANCE)
      expect(Math.abs(quality.nodes / counts.nodes - 1)).toBeLessThanOrEqual(TOLERANCE)
    })
})
