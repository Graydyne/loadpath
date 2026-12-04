import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { refinementNodes } from "../src/pipeline/singularity.ts"

/*
 * The singularity check's node estimate against real re-solve meshes. Each row is one hot spot
 * of a benchmark model: its face, the element size there and the nodes Gmsh actually added when
 * that face alone was refined to half that size (resolve-meshes.json, measured by meshing the
 * first and the refined plan of each case). The estimate decides which spots the re-solve can
 * afford, so it must follow the real meshes both ways: too high and it skips spots that fit, too
 * low and the re-solve is re-meshed without them.
 *
 * Known spread: small faces at features (a 39 mm² hole) come out about 0.6x, because Gmsh grades
 * away from them more slowly than the field asks; faces of plates thinner than the refinement
 * zone come out up to 1.8x, because the zone is cut off by the far side.
 */

interface Recorded {
  readonly model: string
  readonly mesh: string
  readonly nodeDensity: number
  readonly localSize: number
  readonly face: { readonly area: number; readonly perimeter: number }
  readonly addedNodes: number
}

const recorded: readonly Recorded[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "resolve-meshes.json"), "utf8"),
)

const ratio = (r: Recorded) => refinementNodes(r.face, r.localSize, r.nodeDensity) / r.addedNodes

describe("the re-solve node estimate", () => {
  it.each(recorded.map((r) => [`${r.model} at ${r.mesh}, ${r.face.area} mm²`, r] as const))(
    "is within 0.55-1.85x of the real mesh: %s",
    (_, r) => {
      expect(ratio(r)).toBeGreaterThan(0.55)
      expect(ratio(r)).toBeLessThan(1.85)
    },
  )

  it("is unbiased over every recorded spot (geometric mean within 10%)", () => {
    const mean = Math.exp(
      recorded.reduce((sum, r) => sum + Math.log(ratio(r)), 0) / recorded.length,
    )
    expect(mean).toBeGreaterThan(0.9)
    expect(mean).toBeLessThan(1.1)
  })
})
