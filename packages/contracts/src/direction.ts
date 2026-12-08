import { Schema } from "effect"
import { DIRECTION_HINTS, type Direction, FixedDirectionSchema } from "./geometry"
import { type Selector, SelectorSchema } from "./selector"

/*
 * Which way a force, bearing or remote load acts: an axis or a vector (a fixed direction), or a
 * reference to the part that is resolved on the current geometry every time it is used, so it
 * follows a face that tilts on re-import:
 *   {"normal": "face.top"}           square to flat faces, pointing into the part
 *   {"along": "hole1"}               along a hole's, boss's or cylinder's axis
 *   {"along": {"names": ["face.top", "face.+X"]}}   along the straight edge where two faces meet
 * `reverse: true` turns it round. `@loadpath/study` (`direction.ts`) resolves it and refuses a
 * reference that has no such direction (`DirectionNotPlanar`, `DirectionNoAxis`).
 */

const reverse = Schema.optionalKey(
  Schema.Boolean.annotate({ description: "true turns the direction round." }),
)

const NormalDirectionStruct = Schema.Struct({
  normal: SelectorSchema.annotate({
    description: "Flat faces sharing one normal; the load points into the part.",
  }),
  reverse,
}).annotate({ identifier: "NormalDirection" })
/** Named so the types that hold a direction stay small enough for the compiler to write. */
export interface NormalDirectionCodec extends Schema.Struct<typeof NormalDirectionStruct.fields> {}
export const NormalDirectionSchema: NormalDirectionCodec = NormalDirectionStruct
export type NormalDirection = typeof NormalDirectionSchema.Type

const AlongDirectionStruct = Schema.Struct({
  along: SelectorSchema.annotate({
    description:
      "A hole, boss or cylinder (its axis), or the two faces meeting at a straight edge.",
  }),
  reverse,
}).annotate({ identifier: "AlongDirection" })
export interface AlongDirectionCodec extends Schema.Struct<typeof AlongDirectionStruct.fields> {}
export const AlongDirectionSchema: AlongDirectionCodec = AlongDirectionStruct
export type AlongDirection = typeof AlongDirectionSchema.Type

/** A direction taken from the part. */
export type DirectionRef = NormalDirection | AlongDirection

/** What a load's `direction` holds: a fixed direction, or a reference to the part. */
export type DirectionSpec = Direction | DirectionRef

export const isDirectionRef = (d: DirectionSpec): d is DirectionRef => !("vector" in d)

/** The selector a reference points at, and which kind of reference it is. */
export const directionRefParts = (
  d: DirectionRef,
): { readonly by: "normal" | "along"; readonly target: Selector; readonly reverse: boolean } =>
  "normal" in d
    ? { by: "normal", target: d.normal, reverse: d.reverse === true }
    : { by: "along", target: d.along, reverse: d.reverse === true }

const DirectionUnion = Schema.Union([
  FixedDirectionSchema,
  NormalDirectionSchema,
  AlongDirectionSchema,
]).annotate({
  identifier: "LoadDirection",
  ...DIRECTION_HINTS,
  expected:
    'an axis "-Z", a vector [x, y, z], {"normal": <faces>} or {"along": <hole or edge faces>}',
  description:
    'An axis "+X".."-Z", a vector [x, y, z], or from the part: {"normal": "face.top"} (into the part), {"along": "hole1"} (its axis) or {"along": {"names": [two faces meeting at an edge]}}; add "reverse": true to turn it round.',
})
export interface DirectionCodec extends Schema.Union<typeof DirectionUnion.members> {}
export const DirectionSchema: DirectionCodec = DirectionUnion
