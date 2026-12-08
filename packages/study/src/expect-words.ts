import {
  type FaceId,
  type Problem,
  type ProblemCode,
  type Selector,
  FixedDirectionSchema,
  SelectorSchema,
  formatNumber,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { selectorWords } from "./describe"
import type { LoadedGeometry } from "./features"
import { facesPlace } from "./places"

/*
 * What expectation problems share: a request's region resolved to faces, its words, and the
 * problem shape. Every mismatch is an error: the study would answer a question nobody asked.
 */

/** A region the request names, with the faces it resolves to on the loaded part. */
export interface Region {
  readonly selector: Selector
  readonly faces: ReadonlySet<FaceId>
}

/** A selector as a command takes it. */
export const selectorJson = Schema.encodeSync(SelectorSchema)
/** A direction as a command takes it: the axis as written, else the vector. */
export const directionJson = Schema.encodeSync(FixedDirectionSchema)

/** Where faces are, in place words: never a face id. */
export const placeWords = (geometry: LoadedGeometry, faces: Iterable<FaceId>): string =>
  facesPlace(geometry.places, [...faces])

export const regionWords = (geometry: LoadedGeometry, region: Region): string =>
  region.faces.size === 0
    ? selectorWords(region.selector, geometry)
    : placeWords(geometry, region.faces)

export const mismatch = (
  code: ProblemCode,
  message: string,
  fix: string,
  extra: Pick<Problem, "items" | "faces" | "command"> = {},
  severity: Problem["severity"] = "error",
): Problem => ({ code, severity, message, fix, ...extra })

/** A factor between two magnitudes, as a person says it: "1,000× too small". */
export const factorWords = (actual: number, expected: number): string => {
  if (actual === 0) return "zero"
  const ratio = actual / expected
  const factor = ratio >= 1 ? ratio : 1 / ratio
  const slip = [1e3, 1e6].some((k) => Math.abs(factor / k - 1) < 0.02)
  return `${formatNumber(factor)}× too ${ratio >= 1 ? "large" : "small"}${slip ? `. A factor of ${formatNumber(Math.round(factor))} is usually a unit slip` : ""}`
}
