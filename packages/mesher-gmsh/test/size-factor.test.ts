import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { FaceIdSchema, type PlaneFace, fingerprintOf } from "@loadpath/contracts"
import {
  type AutoMeshPart,
  type FaceInfo,
  type Refinement,
  mesh,
  scaledSizing,
  sizeFactorClamps,
} from "../src/index.ts"

// A mesh-independence study (spec 33) multiplies the verdict mesh's whole size field by a factor,
// so its meshes are refined systematically. These check that the factor reaches every size, and
// that a factor that would break a sizing rule is reported instead of silently meshed.

const created: string[] = []
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")

const meshAt = (part: string, factor: number, curvatureFloor?: number) => {
  const workDir = tempDir("loadpath-size-factor-")
  created.push(workDir)
  return Effect.runPromise(
    mesh({
      stepPath: join(EXAMPLES, `${part}.step`),
      workDir,
      globalSize: 2,
      refinements: [],
      order: 2,
      sizeFactor: factor,
      ...(curvatureFloor === undefined ? {} : { curvatureFloor }),
    }).pipe(Effect.timeout("120 seconds"), Effect.provide(ToolsLive)),
  )
}

/** Effective element size (Celik et al. 2008): (volume / elements)^(1/3). */
const effectiveSize = (volume: number, elements: number) => Math.cbrt(volume / elements)

describe("a size factor on the mesh", () => {
  it("scales the whole field: the effective size of a curved part follows the factor", async () => {
    const fine = await meshAt("plate-with-hole", 1)
    const coarse = await meshAt("plate-with-hole", 1.5, fine.curvatureFloor)
    const coarsest = await meshAt("plate-with-hole", 2.25, fine.curvatureFloor)
    // The same part, so effective-size ratios are element-count ratios. The plate's thickness
    // holds a few elements through it at every size, so the measured ratio is below the factor's
    // 1.5 (1.38 at this size); it must stay above Celik et al.'s 1.3, and the two steps alike.
    const h = [fine, coarse, coarsest].map((m) => effectiveSize(1, m.quality.elements))
    const r21 = (h[1] ?? 0) / (h[0] ?? 1)
    const r32 = (h[2] ?? 0) / (h[1] ?? 1)
    expect(r21).toBeGreaterThan(1.3)
    expect(r21).toBeLessThan(1.6)
    expect(Math.abs(r32 / r21 - 1)).toBeLessThan(0.1)
    expect(coarse.curvatureFloor).toBe(fine.curvatureFloor)
  })

  it("scales the estimate's sizes, or adds the scaled ball", () => {
    const refinements: readonly Refinement[] = [
      { by: "faces", faces: [FaceIdSchema.make("f1")], size: 2 },
    ]
    expect(scaledSizing({ globalSize: 4, refinements, sizeFactor: 1.5 })).toEqual({
      globalSize: 6,
      refinements: [{ by: "faces", faces: ["f1"], size: 3 }],
    })
    const ball = { center: [0, 0, 0], radius: 5 } as const
    expect(
      scaledSizing({ globalSize: 4, refinements, sizeFactor: 0.5, sizeBall: ball }).refinements,
    ).toEqual([...refinements, { by: "around", around: ball, size: 1 }])
  })
})

/** Two faces 5 mm apart: a 5 mm wall. */
const plane = (id: string, z: number, nz: number): FaceInfo => {
  const face = {
    kind: "plane",
    id: FaceIdSchema.make(id),
    area: 100,
    centroid: [5, 5, z],
    normal: [0, 0, nz],
    bbox: { min: [0, 0, z], max: [10, 10, z] },
    adjacent: [],
  } as const satisfies Omit<PlaneFace, "fingerprint">
  return { ...face, fingerprint: fingerprintOf(face) }
}

/** A plan with its walls' faces refined to `size`. */
const walls = (size: number): { globalSize: number; refinements: readonly Refinement[] } => ({
  globalSize: 8,
  refinements: [{ by: "faces", faces: [FaceIdSchema.make("f1"), FaceIdSchema.make("f2")], size }],
})

const WALL: AutoMeshPart = {
  bodies: [{ volume: 500, bbox: { min: [0, 0, 0], max: [10, 10, 5] } }],
  faces: [plane("f1", 5, 1), plane("f2", 0, -1)],
}

describe("the rules a factor would break", () => {
  it("reports a wall the scaled size no longer fits one quadratic element through", () => {
    // Half the wall, as the thin-wall rule sizes it: 2.5 × 2.25 = 5.6 mm is one element through.
    expect(sizeFactorClamps(WALL, walls(2.5), 2.25, 0)).toEqual([])
    // 5 × 1.5 = 7.5 mm is still one element; 5 × 2.25 = 11.25 mm is over twice the wall.
    expect(sizeFactorClamps(WALL, walls(5), 1.5, 0)).toEqual([])
    expect(sizeFactorClamps(WALL, walls(5), 2.25, 0).map((c) => c.kind)).toEqual([
      "thinWall",
      "thinWall",
    ])
  })

  it("reports a finer mesh above the element budget", () => {
    const plan = { globalSize: 4, refinements: [] }
    expect(sizeFactorClamps(WALL, plan, 1 / 2.25, 400_000).map((c) => c.kind)).toEqual(["budget"])
    expect(sizeFactorClamps(WALL, plan, 2.25, 400_000)).toEqual([])
  })
})
