import { Schema } from "effect"
import { Vec3Schema } from "../../geometry"
import { SelectorSchema } from "../../selector"
import { RESULT_SPOTS } from "./probe"

/* Section views: the plane results.render draws and results.list reads across. */

/** The axis directions a section plane can face: its normal, along one model axis. */
export const CLIP_NORMALS = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export type ClipNormal = (typeof CLIP_NORMALS)[number]

const ClipNormalSchema = Schema.Union([Schema.Literals(CLIP_NORMALS), Vec3Schema]).annotate({
  description:
    'Which way the cut face looks: the part on that side of the plane is removed. An axis ("+Z" cuts across Z and shows the face from above) or a vector [x, y, z].',
})

const isVector = (n: unknown): n is readonly [number, number, number] => Array.isArray(n)

/**
 * A section view: the part is cut by a plane, the side `normal` points to is removed, and the cut
 * face is filled from the volume field. The plane passes through `through` (a spot of the last
 * run, a point, or faces: their centre, and a flat face's own plane when `normal` is left out),
 * else at `at` along an axis normal, else through the middle of the part.
 */
const ClipStruct = Schema.Struct({
  normal: Schema.optionalKey(ClipNormalSchema),
  at: Schema.optionalKey(
    Schema.Finite.annotate({
      description:
        "With an axis normal: where the plane crosses that axis, the x, y or z coordinate in mm. Default: the middle of the part.",
    }),
  ),
  through: Schema.optionalKey(
    Schema.Union([Schema.Literals(RESULT_SPOTS), Vec3Schema, SelectorSchema]).annotate({
      description:
        '"weakest" or "max" (a spot of the last run), a point [x, y, z] in mm, or a face ("face.top", a query): the plane passes through it; a flat face gives its own plane when normal is left out.',
    }),
  ),
})
/** Interfaces, so the commands that take a section keep inferred types short enough to emit. */
export interface Clip extends Readonly<typeof ClipStruct.Type> {}
export interface ClipJson extends Readonly<typeof ClipStruct.Encoded> {}

export const ClipSchema: Schema.Codec<Clip, ClipJson> = ClipStruct.check(
  Schema.makeFilter(
    (c) =>
      c.normal !== undefined ||
      (c.through !== undefined &&
        !isVector(c.through) &&
        c.through !== "weakest" &&
        c.through !== "max") ||
      'A section needs a normal ("+Z" or [x, y, z]), unless it passes through a flat face, whose plane it takes.',
  ),
  Schema.makeFilter(
    (c) =>
      c.at === undefined ||
      (c.through === undefined && !isVector(c.normal)) ||
      '"at" places an axis section along its axis; with "through" or a vector normal, leave it out.',
  ),
  Schema.makeFilter(
    (c) =>
      !isVector(c.normal) ||
      Math.hypot(c.normal[0], c.normal[1], c.normal[2]) > 1e-9 ||
      "The section normal [0, 0, 0] has no direction.",
  ),
).annotate({ identifier: "Clip" })

/**
 * A section with its plane worked out (what the session sends the app, and what both renderers
 * cut with): an axis or vector normal, and either `at` on the axis or a point it passes through.
 * `label` says what that point is, in words ("the weakest spot", "the top of the base").
 */
export const PlacedClipSchema = Schema.Struct({
  normal: ClipNormalSchema,
  at: Schema.optionalKey(Schema.Finite),
  through: Schema.optionalKey(Vec3Schema),
  label: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "PlacedClip" })
export type PlacedClip = typeof PlacedClipSchema.Type
