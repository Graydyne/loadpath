import type { UpAxis } from "@loadpath/contracts"

/*
 * Which way a part stands in a picture. Pictures are drawn in a Z-up "frame" (the ground grid lies
 * on its z = floor plane); a Y-up part (SolidWorks) sits in it turned +90° about X, so its +Y
 * points up. The geometry, commands and results keep the file's own axes: only the picture turns.
 * The app (apps/web lib/up-frame.ts) and the headless renderer both turn with these.
 */

type V3 = readonly [number, number, number]

/** A model point or direction in the Z-up frame. */
export const modelToFrame = (up: UpAxis, p: V3): [number, number, number] =>
  up === "+Z" ? [p[0], p[1], p[2]] : [p[0], -p[2], p[1]]

/** A frame point or direction in the model's own axes. */
export const frameToModel = (up: UpAxis, p: V3): [number, number, number] =>
  up === "+Z" ? [p[0], p[1], p[2]] : [p[0], p[2], -p[1]]

/** The model axis that points up in the frame, as `floorBelow` names it. */
export const upComponent = (up: UpAxis): "y" | "z" => (up === "+Z" ? "z" : "y")
