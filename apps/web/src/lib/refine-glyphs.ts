import { type FaceId, type Vec3, parseQuantity } from "@loadpath/contracts"
import { Result } from "effect"
import type { RefineView } from "./study-view"

/** The part's surface as refine glyphs read it: triangles per face. */
interface Surface {
  readonly positions: Float32Array
  readonly indices: Uint32Array
}

/** Where mesh controls refine: the triangles of their faces, and the balls they refine inside. */
export interface RefineShapes {
  /** Triangle soup (3 floats per vertex) over every refined face, for a tint. */
  readonly tint: Float32Array
  readonly balls: readonly { readonly center: Vec3; readonly radius: number }[]
}

/**
 * The shapes of the mesh controls that are not suppressed: a refinement on faces tints them, one
 * inside a ball is drawn as that ball. A ball whose radius does not parse draws nothing.
 */
export function refineShapes(
  refinements: readonly RefineView[],
  surface: Surface,
  byFace: ReadonlyMap<FaceId, readonly number[]>,
): RefineShapes {
  const faces = new Set<FaceId>()
  const balls: { center: Vec3; radius: number }[] = []
  for (const r of refinements) {
    if (r.suppressed) continue
    const c = r.command
    if ("around" in c) {
      const radius = parseQuantity(c.around.radius, "length", "positive")
      if (Result.isSuccess(radius))
        balls.push({ center: [...c.around.center], radius: radius.success.value })
      continue
    }
    for (const f of r.faces) faces.add(f as FaceId)
  }
  const out: number[] = []
  for (const f of faces) {
    for (const t of byFace.get(f) ?? []) {
      for (let k = 0; k < 3; k++) {
        const v = surface.indices[t * 3 + k] ?? 0
        out.push(
          surface.positions[v * 3] ?? 0,
          surface.positions[v * 3 + 1] ?? 0,
          surface.positions[v * 3 + 2] ?? 0,
        )
      }
    }
  }
  return { tint: new Float32Array(out), balls }
}
