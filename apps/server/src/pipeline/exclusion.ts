import type { FaceId } from "@loadpath/contracts"
import { wallFaces } from "@loadpath/mesher-gmsh"
import type { LoadedGeometry } from "@loadpath/study"
import type { SpotCause } from "./singularity.ts"

/*
 * How far from a singular edge or boundary the trusted results begin (docs/RESULTS-METHOD.md,
 * "How far from a singularity"): 0.4 t, with t the thinnest wall meeting at the feature. The
 * distance comes from the CAD faces alone, so every mesh of a part excludes the same region and
 * the trusted peak cannot walk into a singularity as the mesh is refined.
 */

/**
 * The IIW hot-spot read-out distance: at 0.4 t from a sharp notch at a plate's surface the notch's
 * non-linear peak has practically vanished (Lee et al. 2010, after Niemi, Fricke and Maddox).
 */
const EXCLUSION_PER_THICKNESS = 0.4

/** Where no wall meets a feature, t is the automatic mesh's global size: diagonal / 40. */
const NO_WALL_DIVISIONS = 40

/** The exclusion distance around a singular feature, mm. */
export type ExclusionOf = (cause: SpotCause) => number

/** The CAD faces that meet at a feature: an edge's two faces, or a boundary's face and its neighbours. */
const facesAt = (geometry: LoadedGeometry, cause: SpotCause): readonly FaceId[] => {
  if (cause.kind === "sharpEdge")
    return geometry.index.edges.find((e) => e.id === cause.edge)?.faces ?? []
  return [cause.face, ...(geometry.faces.get(cause.face)?.adjacent ?? [])]
}

export const exclusionDistances = (geometry: LoadedGeometry): ExclusionOf => {
  const walls = new Map(wallFaces(geometry.index.faces).map((w) => [w.id, w.thickness]))
  const noWall = geometry.diagonal / NO_WALL_DIVISIONS
  const thinnest = (faces: readonly FaceId[]) =>
    Math.min(...faces.map((f) => walls.get(f) ?? Infinity))
  const next = (faces: readonly FaceId[]) =>
    faces.flatMap((f) => geometry.faces.get(f)?.adjacent ?? [])
  return (cause) => {
    const faces = facesAt(geometry, cause)
    // A chamfer or fillet between a feature and its wall is no wall: look one face further.
    const thickness = Number.isFinite(thinnest(faces)) ? thinnest(faces) : thinnest(next(faces))
    return EXCLUSION_PER_THICKNESS * (Number.isFinite(thickness) ? thickness : noWall)
  }
}
