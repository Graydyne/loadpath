import type { ClipNormal, Vec3 } from "@loadpath/contracts"

/*
 * Which way the camera looks, in model coordinates, as last drawn: the viewport's LookTracker
 * writes it each frame it draws. A section placed with one click faces the person: its cut face
 * looks back at the camera.
 */

let look: Vec3 = [-1, -1, -1]

/** The camera's looking direction now (model coordinates, not normalised). */
export const viewLook = (): Vec3 => look

export const setViewLook = (v: Vec3): void => {
  look = v
}

const AXES: readonly (readonly [ClipNormal, Vec3])[] = [
  ["+X", [1, 0, 0]],
  ["-X", [-1, 0, 0]],
  ["+Y", [0, 1, 0]],
  ["-Y", [0, -1, 0]],
  ["+Z", [0, 0, 1]],
  ["-Z", [0, 0, -1]],
]

/**
 * The axis normal most toward the camera: the side between the plane and the person is removed,
 * so the cut face is in view.
 */
export const facingAxis = (looking: Vec3): ClipNormal => {
  let best: ClipNormal = "+Z"
  let score = -Infinity
  for (const [name, a] of AXES) {
    const s = -(a[0] * looking[0] + a[1] * looking[1] + a[2] * looking[2])
    if (s > score) [best, score] = [name, s]
  }
  return best
}
