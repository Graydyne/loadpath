import { Vector3, type OrthographicCamera } from "three"
import type { GridView } from "@loadpath/viewport"

/** World (three.js, Y up) to model (Z up): the inverse of the model group's −90° turn about X. */
const toModel = (v: Vector3): [number, number, number] => [v.x, -v.z, v.y]

/**
 * What the ground grid needs from the app's orthographic camera, in model space: the same
 * `GridView` the headless renderer builds from its projection, so both draw the same grid.
 */
export function gridViewOf(camera: OrthographicCamera, target: Vector3, floor: number): GridView {
  camera.updateMatrixWorld()
  const toward = camera.getWorldDirection(new Vector3()).negate()
  return {
    halfHeight: (camera.top - camera.bottom) / (2 * camera.zoom),
    target: toModel(target),
    toward: toModel(toward),
    floor,
  }
}
