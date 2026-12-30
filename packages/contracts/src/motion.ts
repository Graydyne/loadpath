import { Effect, Schema } from "effect"
import { formatNumber } from "./format"

/*
 * How far a part moves against how far its analysis can follow it. Every verdict carries this
 * reading, and whatever says a part holds, passes or is best reads it from there: a modulus typed
 * in MPa for GPa leaves the stress as it was and moves the part 1000 times further.
 */

export const MotionSchema = Schema.Union([
  /** Nothing moves the part: a heat study, or natural frequencies about the part at rest. */
  Schema.Struct({ kind: Schema.Literal("none") }),
  /** A small-motion analysis: the largest displacement judged, over the part's size (a fraction). */
  Schema.Struct({ kind: Schema.Literal("small"), share: Schema.Finite }),
  /** Large deformation: the analysis follows the part however far it moves. */
  Schema.Struct({ kind: Schema.Literal("large") }),
]).annotate({ identifier: "Motion" })
export type Motion = typeof MotionSchema.Type

/** A motion as kept: null for a refused run, and for one kept before motion was judged. */
export const KeptMotionSchema = Schema.NullOr(MotionSchema).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
)

export const NO_MOTION: Motion = { kind: "none" }

/** The motion of a small-motion analysis; both in mm, the size a bounding-box diagonal. */
export const smallMotion = (displacement: number, partSize: number): Motion => ({
  kind: "small",
  share: displacement / partSize,
})

/** The motion under every load times `k`. */
export const scaledMotion = (motion: Motion, k: number): Motion =>
  motion.kind === "small" ? { kind: "small", share: motion.share * k } : motion

/** Above this fraction of its size a part moves further than a linear analysis can follow. */
const LARGE_DISPLACEMENT = 0.1

/** How far the part moves as a share of its size ("279 %"), when that is too far to follow. */
export const pastSmallMotion = (motion: Motion | null): string | null =>
  motion?.kind === "small" && motion.share > LARGE_DISPLACEMENT
    ? `${formatNumber(motion.share * 100, 2)} %`
    : null
