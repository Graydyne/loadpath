import {
  type FaceId,
  type MeshFailureDetails,
  issueNounsOn,
  meshBreakingFaces,
} from "@loadpath/contracts"
import type { LoadedGeometry } from "./features"
import { faceName } from "./places"

/*
 * Where meshing failed, in words: each face by its place, with the import report's word for what
 * is wrong there when the report flagged it. When the mesher could not say where (Gmsh's 3D check
 * gives only a point), the faces the import report flagged as breaking meshes are the likely ones.
 */

/** Most faces a failure names: past this the words stop being a place. */
const MAX_FACES = 6

/** One face in words: "the top of the base (a sliver face in the import report)". */
const faceWords = (geometry: LoadedGeometry, face: FaceId): string => {
  const place = faceName(geometry.places, face)
  const report = geometry.index.report
  const nouns = report === undefined ? [] : issueNounsOn(report, face)
  return nouns.length === 0
    ? place
    : `${place} (${article(nouns.join(" and "))} in the import report)`
}

const article = (noun: string): string => `${/^[aeiou]/.test(noun) ? "an" : "a"} ${noun}`

/**
 * A MeshingFailed error's details: the faces the mesher named on this geometry, else the import
 * report's mesh-breaking faces as the likely ones; null when neither names a face.
 */
export const meshFailureDetails = (
  geometry: LoadedGeometry,
  named: readonly FaceId[],
  log: string | undefined,
): MeshFailureDetails | null => {
  const known = named.filter((f) => geometry.faces.has(f))
  const likely = known.length === 0
  const faces = (
    likely
      ? (geometry.index.report === undefined
          ? []
          : meshBreakingFaces(geometry.index.report)
        ).filter((f) => geometry.faces.has(f))
      : known
  ).slice(0, MAX_FACES)
  const [first, ...rest] = faces
  if (first === undefined) return null
  const places = [faceWords(geometry, first), ...rest.map((f) => faceWords(geometry, f))] as const
  return { faces: [first, ...rest], places, likely, ...(log === undefined ? {} : { log }) }
}

const list = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join("; ")} and ${words[words.length - 1]}`

/** The failure said in place words: where it failed, or where it most likely did. */
export const meshFailureSentence = (details: MeshFailureDetails): string =>
  details.likely
    ? `Gmsh could not mesh the part without saying where; the import report found trouble at ${list(details.places)}, most likely the cause.`
    : `Gmsh could not mesh ${list(details.places)}.`
