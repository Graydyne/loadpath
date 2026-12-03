import type { Camera, Object3D, Vector3 } from "three"

const reducedMotion =
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Deformation multiplier at a time. Animating loops 1.6 s ease-in-out between undeformed and
 * fully deformed; with reduced motion it stays at full deformation.
 */
export function deformAt(seconds: number, deform: number, animate: boolean): number {
  if (!animate || reducedMotion) return deform
  return deform * (0.5 - 0.5 * Math.cos((seconds * 2 * Math.PI) / 1.6))
}

/** Where a point in an object's local space lands on the canvas, in CSS pixels from top left. */
export interface ScreenPoint {
  readonly x: number
  readonly y: number
  /** False when the point is outside the camera's depth range. */
  readonly visible: boolean
}

/**
 * Project a point given in `anchor`'s local space to the canvas. Refreshes the anchor's world
 * matrix first: three.js updates it only while rendering, and overlays are placed in useFrame,
 * before the render, so the stored matrix may be the previous frame's (identity on the first).
 */
export function projectToScreen(
  anchor: Object3D,
  local: Vector3,
  camera: Camera,
  size: { readonly width: number; readonly height: number },
): ScreenPoint {
  anchor.updateWorldMatrix(true, false)
  const v = local.clone().applyMatrix4(anchor.matrixWorld).project(camera)
  return {
    x: ((v.x + 1) / 2) * size.width,
    y: ((1 - v.y) / 2) * size.height,
    visible: Math.abs(v.z) <= 1,
  }
}
