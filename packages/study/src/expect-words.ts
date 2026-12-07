import {
  type ExpectedLoad,
  type FaceId,
  type Problem,
  type ProblemCode,
  type Selector,
  type SuggestedFix,
  FixedDirectionSchema,
  SelectorSchema,
  formatNumber,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { selectorWords } from "./describe"
import type { LoadedGeometry } from "./features"
import { directionWords, forceWords, quantityWords } from "./intent"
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

/** "a 1 kN force along +Y", "a 2 MPa pressure", "gravity of 9.81 m/s^2 along −Z (down)". */
export const expectedLoadWords = (e: ExpectedLoad): string => {
  const along = "direction" in e && e.direction !== undefined
  const dir = along ? ` along ${directionWords(e.direction.vector)}` : ""
  switch (e.kind) {
    case "force":
      return `a ${forceWords(e.value)} force${dir}`
    case "pressure":
      return `a ${quantityWords(e.value)} pressure`
    case "gravity":
      return `gravity of ${quantityWords(e.value)}${dir}`
  }
}

/** A factor between two magnitudes, as a person says it: "1,000× too small". */
export const factorWords = (actual: number, expected: number): string => {
  if (actual === 0) return "zero"
  const ratio = actual / expected
  const factor = ratio >= 1 ? ratio : 1 / ratio
  const slip = [1e3, 1e6].some((k) => Math.abs(factor / k - 1) < 0.02)
  return `${formatNumber(factor)}× too ${ratio >= 1 ? "large" : "small"}${slip ? `. A factor of ${formatNumber(Math.round(factor))} is usually a unit slip` : ""}`
}

/** The load.add that would add the request's load, when the request says enough to build one. */
export const addLoadCommand = (e: ExpectedLoad): SuggestedFix | null => {
  switch (e.kind) {
    case "force":
      return e.on === undefined || e.direction === undefined
        ? null
        : {
            cmd: "load.add",
            kind: "force",
            target: selectorJson(e.on),
            value: e.value.text,
            direction: directionJson(e.direction),
          }
    case "pressure":
      return e.on === undefined
        ? null
        : { cmd: "load.add", kind: "pressure", target: selectorJson(e.on), value: e.value.text }
    case "gravity":
      return e.direction === undefined
        ? null
        : {
            cmd: "load.add",
            kind: "gravity",
            value: e.value.text,
            direction: directionJson(e.direction),
          }
  }
}
