import {
  type Direction,
  type DirectionRef,
  type DirectionSpec,
  type FaceId,
  type FaceInfo,
  type LoadpathErrorOf,
  type UnitVec3,
  type Vec3,
  cross,
  directionRefParts,
  dot,
  formatSelector,
  isDirectionRef,
  loadpathError,
  normalise,
  scale,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadedGeometry } from "./features"
import { type LoadItem, type NonEmpty, type Target, membersFaces } from "./model"
import { facesPlace } from "./places"

/*
 * A load's direction taken from the part: square to flat faces ("normal"), or along a hole's
 * axis or the straight edge where two faces meet ("along"). The reference is a target like any
 * other (resolved when the load is added, re-matched on re-import), and the vector is worked out
 * from its faces every time it is used, so a load normal to a face follows that face when it
 * tilts. apply refuses a reference without such a direction, checkStudy reports one after a
 * re-import, and the request builder takes the vector from here. Nothing else decides.
 */

export type DirectionError = LoadpathErrorOf<"DirectionNotPlanar" | "DirectionNoAxis">

/** Faces within 2° share a normal or an axis. */
const PARALLEL_COS = Math.cos((2 * Math.PI) / 180)

/** A direction worked out from the part, with what it is in words. */
export interface ResolvedDirection {
  readonly direction: Direction
  /** "normal to the top of the base, into the part", "along the axis of the left hole in the base". */
  readonly words: string
}

const negate = (v: UnitVec3): UnitVec3 => scale(v, -1) as unknown as UnitVec3

/** The sign an axis has no reason to prefer, fixed: its largest component is positive. */
const canonical = (v: UnitVec3): UnitVec3 => {
  const i = [0, 1, 2].reduce((b, k) => (Math.abs(v[k] ?? 0) > Math.abs(v[b] ?? 0) ? k : b), 0)
  return (v[i] ?? 0) < 0 ? negate(v) : v
}

const fixed = (vector: UnitVec3): Direction => ({ vector, label: null })

const facesOf = (target: Target, geometry: LoadedGeometry): readonly FaceInfo[] =>
  membersFaces(target.members).flatMap((id) => geometry.faces.get(id) ?? [])

const planeNormal = (f: FaceInfo): UnitVec3 | null =>
  f.kind === "plane" ? normalise(f.normal) : null

const axisOf = (f: FaceInfo): UnitVec3 | null =>
  f.kind === "cylinder" || f.kind === "cone" ? normalise(f.axis.direction) : null

const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(dot(a, b)) >= PARALLEL_COS

/** Faces in words: place words on the part; the app's preview passes its own. */
type Namer = (faces: readonly FaceInfo[]) => string

const placeNamer =
  (geometry: LoadedGeometry): Namer =>
  (faces) =>
    facesPlace(
      geometry.places,
      faces.map((f) => f.id),
    )

const notPlanar = (message: string, ref: DirectionRef): DirectionError => {
  const { target } = directionRefParts(ref)
  return loadpathError(
    "DirectionNotPlanar",
    message,
    `Pick flat faces that face one way for "normal", or load along its axis instead: {"along": ${JSON.stringify(formatSelector(target))}}.`,
  )
}

const noAxis = (message: string): DirectionError =>
  loadpathError(
    "DirectionNoAxis",
    message,
    'For "along", pick a hole, boss or cylinder (its axis), or the two faces that meet at a straight edge, as {"along": {"names": [one face, the face it meets]}}; for a flat face use {"normal": …}.',
  )

/** Square to flat faces that share one normal; the load points into the part unless reversed. */
const normalOf = (
  ref: DirectionRef,
  faces: NonEmpty<FaceInfo>,
  words: Namer,
): Result.Result<ResolvedDirection, DirectionError> => {
  const curved = faces.filter((f) => planeNormal(f) === null)
  if (curved.length > 0)
    return Result.fail(
      notPlanar(
        `A load normal to faces needs flat faces, but ${words(curved)} ${curved.length === 1 ? "is" : "are"} not flat.`,
        ref,
      ),
    )
  const [first] = faces
  const outward = planeNormal(first)
  if (outward === null || !faces.every((f) => parallel(planeNormal(f) ?? outward, outward)))
    return Result.fail(
      notPlanar(`${words(faces)} do not face one way, so they have no one normal.`, ref),
    )
  const back = directionRefParts(ref).reverse
  const same = faces.every((f) => dot(planeNormal(f) ?? outward, outward) > 0)
  if (!same)
    return Result.fail(
      notPlanar(`${words(faces)} face opposite ways, so they have no one normal.`, ref),
    )
  return Result.succeed({
    direction: fixed(back ? outward : negate(outward)),
    words: `normal to ${words(faces)}, ${back ? "out of" : "into"} the part`,
  })
}

/** Where two faces meet, when they do: the straight edge's direction. */
const edgeOf = (a: FaceInfo, b: FaceInfo): UnitVec3 | null => {
  if (!a.adjacent.includes(b.id) && !b.adjacent.includes(a.id)) return null
  const na = planeNormal(a)
  const nb = planeNormal(b)
  if (na !== null && nb !== null) return parallel(na, nb) ? null : normalise(cross(na, nb))
  // A flat face along a cylinder meets it in a straight line parallel to the axis.
  const axis = axisOf(a) ?? axisOf(b)
  const normal = na ?? nb
  return axis !== null && normal !== null && Math.abs(dot(axis, normal)) < 1 - PARALLEL_COS
    ? axis
    : null
}

/** Along one axis (holes, bosses, cylinders), or along the straight edge two faces meet at. */
const alongOf = (
  ref: DirectionRef,
  faces: NonEmpty<FaceInfo>,
  words: Namer,
): Result.Result<ResolvedDirection, DirectionError> => {
  const back = directionRefParts(ref).reverse
  const turn = (v: UnitVec3): Direction => fixed(back ? negate(canonical(v)) : canonical(v))
  const [first, second] = faces
  const axes = faces.map(axisOf)
  const axis = axes[0] ?? null
  if (axis !== null && axes.every((a) => a !== null && parallel(a, axis)))
    return Result.succeed({
      direction: turn(axis),
      words: `along the axis of ${words(faces)}`,
    })
  if (faces.length === 2 && second !== undefined) {
    const edge = edgeOf(first, second)
    if (edge !== null)
      return Result.succeed({
        direction: turn(edge),
        words: `along the edge where ${words([first])} meets ${words([second])}`,
      })
    return Result.fail(
      noAxis(`${words(faces)} do not meet at a straight edge, so there is no line to load along.`),
    )
  }
  return Result.fail(
    noAxis(
      faces.length === 1 && planeNormal(first) !== null
        ? `${words(faces)} is flat: it has a normal, not an axis to load along.`
        : `${words(faces)} ${faces.length === 1 ? "has" : "have"} no one axis to load along.`,
    ),
  )
}

/** The direction a reference gives on its resolved faces, on the current geometry. */
export const referenceDirection = (
  ref: DirectionRef,
  reference: Target,
  geometry: LoadedGeometry,
): Result.Result<ResolvedDirection, DirectionError> => {
  const [first, ...rest] = facesOf(reference, geometry)
  if (first === undefined)
    return Result.fail(noAxis("The faces the direction was taken from are gone."))
  return directionOnFaces(ref, [first, ...rest], placeNamer(geometry))
}

/**
 * The direction a reference gives on these faces, named by `words`: the one rule, used on the
 * study's geometry and by the app to draw a draft before it is sent.
 */
export const directionOnFaces = (
  ref: DirectionRef,
  faces: NonEmpty<FaceInfo>,
  words: Namer,
): Result.Result<ResolvedDirection, DirectionError> =>
  directionRefParts(ref).by === "normal" ? normalOf(ref, faces, words) : alongOf(ref, faces, words)

/**
 * Which way a load acts now. Null for pressure, which acts along each face's normal; a fixed
 * direction as written; a reference worked out on `geometry` (refused when it has no such
 * direction, or no part is loaded to take it from).
 */
export const loadDirection = (
  item: LoadItem,
  geometry: LoadedGeometry | null,
): Result.Result<ResolvedDirection, DirectionError> | null => {
  const c = item.command
  if (c.kind === "pressure") return null
  const spec: DirectionSpec = c.direction
  if (!isDirectionRef(spec)) return Result.succeed({ direction: spec, words: "" })
  const reference = "reference" in item ? item.reference : undefined
  if (geometry === null || reference === undefined)
    return Result.fail(noAxis("No part is loaded to take the direction from."))
  return referenceDirection(spec, reference, geometry)
}

/** The faces a load's direction is taken from, when it is a reference. */
export const referenceFaces = (item: LoadItem): readonly FaceId[] =>
  "reference" in item && item.reference !== undefined ? membersFaces(item.reference.members) : []
