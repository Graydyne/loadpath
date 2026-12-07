import {
  DeformScaleSchema,
  type DeformScale,
  LegendRangeSchema,
  type LegendRangeSetting,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"

/*
 * What a person types into the legend's range and the deformation scale, parsed once by the same
 * schemas view.set and results.render decode with: the store only ever holds a valid setting.
 */

const decodeRange = Schema.decodeUnknownResult(LegendRangeSchema)
const decodeScale = Schema.decodeUnknownResult(DeformScaleSchema)

/** A typed number, or undefined for an empty box; NaN for anything else (the schema refuses it). */
const typed = (text: string): number | undefined =>
  text.trim() === "" ? undefined : Number(text.trim().replace("−", "-"))

/**
 * The legend's min and max boxes as a range: an empty box stays automatic, both empty is the
 * automatic range. A min at or above the max, or text that is not a number, is refused with the
 * reason in plain words.
 */
export function parseRange(
  min: string,
  max: string,
): { readonly range: LegendRangeSetting } | { readonly error: string } {
  const lo = typed(min)
  const hi = typed(max)
  if (lo === undefined && hi === undefined) return { range: "auto" }
  const decoded = decodeRange({
    ...(lo === undefined ? {} : { min: lo }),
    ...(hi === undefined ? {} : { max: hi }),
  })
  if (Result.isSuccess(decoded)) return { range: decoded.success }
  return {
    error:
      lo !== undefined && hi !== undefined && lo >= hi
        ? "The min must be below the max."
        : "Type a number, or leave the box empty for automatic.",
  }
}

/** A typed deformation factor: a number above zero (1 is the true scale). */
export function parseScale(
  text: string,
): { readonly scale: DeformScale } | { readonly error: string } {
  const decoded = decodeScale(typed(text) ?? Number.NaN)
  return Result.isSuccess(decoded)
    ? { scale: decoded.success }
    : { error: "Type a factor above 0; 1 is the true scale." }
}
