import { Matrix4, Vector3, type Camera, type Object3D } from "three"

/**
 * Whether the person asked for reduced motion, read now: everything that moves in the 3D view asks
 * this when it moves, so the setting takes effect without a reload.
 */
export const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

/**
 * Deformation multiplier at a time. Animating loops 1.6 s ease-in-out between undeformed and
 * fully deformed; with reduced motion it stays at full deformation.
 */
export function deformAt(seconds: number, deform: number, animate: boolean): number {
  if (!animate || reducedMotion()) return deform
  return deform * (0.5 - 0.5 * Math.cos((seconds * 2 * Math.PI) / 1.6))
}

/** How long the agent's pointer takes to glide to a new spot. */
const GLIDE_S = 0.45

/**
 * How far along its glide the agent's pointer is, `seconds` after it set off (0 to 1, smoothstep);
 * under reduced motion it is already there.
 */
export function glideAt(seconds: number): number {
  if (reducedMotion()) return 1
  const t = Math.min(1, Math.max(0, seconds / GLIDE_S))
  return t * t * (3 - 2 * t)
}

/** Where a point in an object's local space lands on the canvas, in CSS pixels from top left. */
export interface ScreenPoint {
  readonly x: number
  readonly y: number
  /** False when the point is outside the camera's depth range (the part may still hide it). */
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

/**
 * The unit direction toward an orthographic camera, in `anchor`'s local (model) space: what
 * `hiddenFrom` takes to ask whether the part hides a point from this view, as the headless
 * renderer's depth test does.
 */
export function facingFrom(anchor: Object3D, camera: Camera): [number, number, number] {
  anchor.updateWorldMatrix(true, false)
  camera.updateMatrixWorld()
  const toCamera = camera.getWorldDirection(new Vector3()).negate()
  const toLocal = new Matrix4().extractRotation(anchor.matrixWorld).invert()
  const d = toCamera.applyMatrix4(toLocal).normalize()
  return [d.x, d.y, d.z]
}
