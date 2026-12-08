import { Schema } from "effect"
import { type Vec3, Vec3Schema } from "../geometry"
import { SelectorSchema, TargetSelectorSchema } from "../selector"

/* Field schemas every command family shares. */

export const OptionalName = Schema.optionalKey(
  Schema.NonEmptyString.annotate({
    description: 'Display name shown in the study tree and report, e.g. "Bolt holes".',
  }),
)

export const target = (description: string) => SelectorSchema.annotate({ description })

/** A support's or load's target: any selector, or a patch on part of one flat face. */
export const supportOrLoadTarget = (description: string) =>
  TargetSelectorSchema.annotate({ description })

/**
 * A point a remote load, support or mass acts at: [x, y, z] in mm, or a place on the part
 * (a hole's axis point on its face, or faces' centroid). docs/specs/loads-elements-results/04.
 */
export const RemotePointSchema = Schema.Union([
  Vec3Schema,
  Schema.Struct({ at: SelectorSchema }),
]).annotate({ identifier: "RemotePoint" })
export type RemotePoint = typeof RemotePointSchema.Type

/** True for a point given as a place on the part ({"at": "hole1"}), not as coordinates. */
export const isPlacedPoint = (p: RemotePoint): p is Exclude<RemotePoint, Vec3> => !Array.isArray(p)
