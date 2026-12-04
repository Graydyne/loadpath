import type { GeometryScene } from "../state/scene-loader"
import type { StudySnapshot } from "../protocol"
import { loadError, type SceneLoad } from "../state/scene-load"

/**
 * What the 3D view can draw: nothing yet (no part), the part on its way (its scene is loading),
 * the part, or why it could not load. Every layer over the canvas (cursor, callouts, triad,
 * toolbar, legend) draws only when "ready", so nothing appears before the part it sits on.
 */
export type ViewportPhase = "empty" | "loading" | "ready" | "error"

export function viewportPhase(
  snap: Pick<StudySnapshot, "geometry"> | null,
  scene: Pick<GeometryScene, "key"> | null,
  load: SceneLoad,
): ViewportPhase {
  const g = snap?.geometry
  if (g?.status !== "loaded" || g.tessellation === null) return "empty"
  if (scene?.key === g.tessellation.positions) return "ready"
  return loadError(load, g.tessellation.positions) !== null ? "error" : "loading"
}
