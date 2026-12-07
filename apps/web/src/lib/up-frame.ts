import type { UpAxis, Vec3 } from "@loadpath/contracts"
import { frameToModel, modelToFrame, upComponent } from "@loadpath/viewport"
import type { StudySnapshot } from "../protocol"

/*
 * Which way is up in the view, and nothing else. The scene is three.js's Y-up world; a Z-up
 * "frame" sits under it, turned −90° about X (`MODEL_ROTATION`), and holds the ground grid. The
 * part sits in the frame turned by `UP_TURN[up]`: not at all for a Z-up part, +90° about X for a
 * Y-up one (SolidWorks), so its +Y points up. The geometry, every command and every result keep
 * the file's own axes; only these turns change.
 */

/** The part's turn inside the Z-up frame (Euler XYZ, radians). */
export const UP_TURN: Readonly<Record<UpAxis, [number, number, number]>> = {
  "+Z": [0, 0, 0],
  "+Y": [Math.PI / 2, 0, 0],
}

// The turn itself is shared with the headless renderer (@loadpath/viewport up.ts).
export { frameToModel, modelToFrame, upComponent }

/** The Z-up frame in three.js's Y-up world: the frame group is turned −90° about X. */
const frameToWorld = (p: Vec3): Vec3 => [p[0], p[2], -p[1]]
const worldToFrame = (p: Vec3): Vec3 => [p[0], -p[2], p[1]]

/** A model point or direction in three.js world space. */
export const modelToWorldUp = (up: UpAxis, p: Vec3): Vec3 => frameToWorld(modelToFrame(up, p))

/** A world point or direction in the model's own axes. */
export const worldToModelUp = (up: UpAxis, p: Vec3): Vec3 => frameToModel(up, worldToFrame(p))

/** The way up the study shows its part: Z until a part says otherwise. */
export const upOf = (snap: StudySnapshot | null): UpAxis =>
  snap?.geometry.status === "loaded" ? snap.geometry.up : "+Z"

/** The other way up, for the Views menu's switch. */
export const otherUp = (up: UpAxis): UpAxis => (up === "+Z" ? "+Y" : "+Z")
