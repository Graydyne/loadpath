import { type Brand, Schema } from "effect"

export type FaceId = string & Brand.Brand<"FaceId">
export type EdgeId = string & Brand.Brand<"EdgeId">
export type BodyId = string & Brand.Brand<"BodyId">

export const FaceIdSchema = Schema.NonEmptyString.pipe(Schema.brand("FaceId")).annotate({
  description: 'A face id from the geometry index, e.g. "f12".',
})
export const EdgeIdSchema = Schema.NonEmptyString.pipe(Schema.brand("EdgeId"))
export const BodyIdSchema = Schema.NonEmptyString.pipe(Schema.brand("BodyId"))
