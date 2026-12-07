import {
  AXIS_LABELS,
  BEARING_AXIAL_TOLERANCE,
  type RadialPoint,
  type Direction,
  type FaceId,
  type FaceInfo,
  type LoadpathErrorOf,
  type SupportKind,
  type UnitVec3,
  type Vec3,
  add,
  axisVector,
  bearingPressure,
  cross,
  dot,
  formatNumber,
  formatVector,
  loadpathError,
  normalise,
  scale,
  sub,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadedGeometry } from "./features"
import type { NonEmpty, Target } from "./model"
import { countPlaces, faceName } from "./places"

/*
 * Which faces each support and bearing load fits, following SolidWorks: a Roller/Slider (sliding)
 * needs flat faces, a Fixed Hinge (pinned) and a bearing load need cylindrical ones. apply refuses
 * a misfit when the item is added, checkStudy reports one after a re-import, and the request
 * builder and the kinematic check build from the shapes returned here. Nothing else decides.
 */

/** A flat face with its unit outward normal. */
export interface PlaneFace {
  readonly face: FaceInfo
  readonly normal: UnitVec3
}

/** A cylindrical face with its axis (unit direction) and radius. */
export interface CylinderFace {
  readonly face: FaceInfo
  readonly axis: { readonly origin: Vec3; readonly direction: UnitVec3 }
  readonly radius: number
}

/** One hole or boss of a target: the axis a pin turns about or a bearing load pushes across. */
export interface AxisMember {
  readonly faces: NonEmpty<CylinderFace>
  readonly axis: CylinderFace["axis"]
  /** Total area of the member's faces, mm². */
  readonly area: number
}

/** Flat faces sharing one normal: a sliding support blocks motion along it. */
export interface PlaneGroup {
  readonly normal: UnitVec3
  readonly faces: NonEmpty<PlaneFace>
}

export type SupportGeometry =
  | { readonly kind: "fixed"; readonly faces: readonly FaceInfo[] }
  | { readonly kind: "pinned"; readonly members: NonEmpty<AxisMember> }
  | { readonly kind: "sliding"; readonly planes: NonEmpty<PlaneGroup> }

export interface BearingGeometry {
  readonly members: NonEmpty<AxisMember>
}

/** The codes a misfit fails with, in support.add and as a check Problem alike. */
export type ShapeError = LoadpathErrorOf<
  | "SlidingNeedsPlane"
  | "TargetNotCylindrical"
  | "BearingAlongAxis"
  | "BearingFacesMissLoad"
  // A load's direction taken from faces that give none (direction.ts).
  | "DirectionNotPlanar"
  | "DirectionNoAxis"
>

const asPlane = (face: FaceInfo): PlaneFace | null => {
  const normal = face.kind === "plane" ? normalise(face.normal) : null
  return normal === null ? null : { face, normal }
}

const asCylinder = (face: FaceInfo): CylinderFace | null => {
  if (face.kind !== "cylinder") return null
  const direction = normalise(face.axis.direction)
  return direction === null || !(face.radius > 0)
    ? null
    : { face, axis: { origin: face.axis.origin, direction }, radius: face.radius }
}

/** The fit rule for one face, for a UI that checks a pick before it becomes a target. */
export const faceFits = (kind: SupportKind | "bearing", face: FaceInfo): boolean =>
  kind === "fixed" ? true : kind === "sliding" ? asPlane(face) !== null : asCylinder(face) !== null

/** Faces in words, never ids: "the bore of the left hole in the base and the top of the base". */
const placeWords = (ids: readonly FaceId[], geometry: LoadedGeometry): string => {
  const { places, moreFaces } = countPlaces(
    ids.map((id) => ({ words: faceName(geometry.places, id), faces: 1 })),
  )
  return moreFaces > 0
    ? `${places.join(", ")} and ${moreFaces} more ${moreFaces === 1 ? "face" : "faces"}`
    : places.length <= 1
      ? (places[0] ?? "")
      : `${places.slice(0, -1).join(", ")} and ${places.at(-1)}`
}

const shapeError = (code: ShapeError["_tag"], message: string, fix: string): ShapeError =>
  loadpathError(code, message, fix)

const mapNonEmpty = <A, B>(xs: NonEmpty<A>, f: (a: A) => B): NonEmpty<B> => [
  f(xs[0]),
  ...xs.slice(1).map(f),
]

const present = <S>(xs: NonEmpty<S | null>): xs is NonEmpty<S> => xs.every((x) => x !== null)
const allPresent = <S>(xss: NonEmpty<NonEmpty<S | null>>): xss is NonEmpty<NonEmpty<S>> =>
  xss.every(present)

/** Every face of every member as `shape`, or the ids of the faces that are not. */
const facesAs = <S>(
  target: Target,
  geometry: LoadedGeometry,
  shape: (face: FaceInfo) => S | null,
): Result.Result<NonEmpty<NonEmpty<S>>, readonly FaceId[]> => {
  const shapeOf = (id: FaceId): S | null => {
    const face = geometry.faces.get(id)
    return face === undefined ? null : shape(face)
  }
  const members = mapNonEmpty(target.members, (m) => mapNonEmpty(m.faces, (ref) => shapeOf(ref.id)))
  return allPresent(members)
    ? Result.succeed(members)
    : Result.fail(
        target.members
          .flatMap((m) => m.faces.filter((ref) => shapeOf(ref.id) === null))
          .map((r) => r.id),
      )
}

const holeExample = (geometry: LoadedGeometry): string =>
  geometry.features.find((f) => f.kind === "hole")?.name ?? "hole1"

const axisMembers = (
  target: Target,
  geometry: LoadedGeometry,
  what: string,
  instead: string,
): Result.Result<NonEmpty<AxisMember>, ShapeError> =>
  Result.mapBoth(facesAs(target, geometry, asCylinder), {
    onFailure: (bad) =>
      shapeError(
        "TargetNotCylindrical",
        `A ${what} needs cylindrical faces such as a hole or boss, but ${placeWords(bad, geometry)} ${bad.length === 1 ? "is" : "are"} not cylindrical.`,
        `Target a hole or boss instead, e.g. "${holeExample(geometry)}"; for flat faces use ${instead}.`,
      ),
    onSuccess: (members) =>
      mapNonEmpty(members, (faces) => ({
        faces,
        axis: faces[0].axis,
        area: faces.reduce((sum, f) => sum + f.face.area, 0),
      })),
  })

/** Flat faces grouped by normal (parallel within 0.8°, either sign). */
const planeGroups = (
  target: Target,
  geometry: LoadedGeometry,
): Result.Result<NonEmpty<PlaneGroup>, ShapeError> =>
  Result.mapBoth(facesAs(target, geometry, asPlane), {
    onFailure: (bad) =>
      shapeError(
        "SlidingNeedsPlane",
        `A sliding support needs flat faces, but ${placeWords(bad, geometry)} ${bad.length === 1 ? "is" : "are"} curved, so ${bad.length === 1 ? "it has" : "they have"} no single plane to slide in.`,
        'Target flat faces with a sliding support, or hold a hole or boss with a "pinned" support instead.',
      ),
    onSuccess: ([[first, ...restOfFirst], ...rest]) => {
      const groups: [PlaneGroupDraft, ...PlaneGroupDraft[]] = [
        { normal: first.normal, faces: [first] },
      ]
      for (const plane of [...restOfFirst, ...rest.flat()]) {
        const group = groups.find((g) => Math.abs(dot(g.normal, plane.normal)) > 0.9999)
        if (group === undefined) groups.push({ normal: plane.normal, faces: [plane] })
        else group.faces.push(plane)
      }
      return groups
    },
  })

interface PlaneGroupDraft {
  readonly normal: UnitVec3
  readonly faces: [PlaneFace, ...PlaneFace[]]
}

/** What a support of `kind` holds on `target`, or why the target's faces don't fit it. */
export const supportGeometry = (
  kind: SupportKind,
  target: Target,
  geometry: LoadedGeometry,
): Result.Result<SupportGeometry, ShapeError> => {
  switch (kind) {
    case "fixed":
      return Result.succeed({
        kind,
        faces: target.members.flatMap((m) =>
          m.faces.flatMap((ref) => geometry.faces.get(ref.id) ?? []),
        ),
      })
    case "pinned":
      return Result.map(
        axisMembers(target, geometry, "pinned support", 'a "fixed" or "sliding" support'),
        (members) => ({ kind, members }),
      )
    case "sliding":
      return Result.map(planeGroups(target, geometry), (planes) => ({ kind, planes }))
  }
}

const directionWords = (d: Direction): string => d.label ?? formatVector(d.vector)

/** An axis label square to `axis`, for a fix that can be pasted. */
const acrossExample = (axis: UnitVec3): string =>
  AXIS_LABELS.find((l) => Math.abs(dot(axisVector(l), axis)) <= BEARING_AXIAL_TOLERANCE) ??
  "a direction perpendicular to it"

/** The degrees between `direction` and the plane square to `axis`, as words. */
const offAcross = (direction: UnitVec3, axis: UnitVec3): string => {
  const degrees = (Math.asin(Math.min(1, Math.abs(dot(direction, axis)))) * 180) / Math.PI
  return degrees > 89.5
    ? "along the axis of"
    : `${formatNumber(degrees)}° off square to the axis of`
}

const ARC_SAMPLES = 64

/** Solve sin(x)/x = ratio for x in [0, π] (it falls from 1 to 0 there). */
const halfSpan = (ratio: number): number => {
  let [lo, hi] = [0, Math.PI]
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (Math.sin(mid) / mid > ratio) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * Points around the arc a cylindrical face covers, as unit radial directions in the plane across
 * its axis, weighted by area. The arc comes from the face's centroid: a face spanning 2x radians
 * has its centroid r·sin(x)/x off the axis, towards the arc's middle.
 */
const arcPoints = (f: CylinderFace, e1: UnitVec3, e2: Vec3): RadialPoint[] => {
  const a = f.axis.direction
  const d = sub(f.face.centroid, f.axis.origin)
  const radial = sub(d, scale(a, dot(d, a)))
  const middle = normalise(radial) ?? e1
  const side = cross(a, middle)
  const x = halfSpan(Math.min(1, Math.hypot(...radial) / f.radius))
  return Array.from({ length: ARC_SAMPLES }, (_, k) => {
    const phi = -x + ((k + 0.5) * 2 * x) / ARC_SAMPLES
    const r = add(scale(middle, Math.cos(phi)), scale(side, Math.sin(phi)))
    return { u: dot(r, e1), v: dot(r, e2), w: f.face.area / ARC_SAMPLES }
  })
}

/** Whether contact pressure on the member's faces can carry a push along `across`. */
const carries = (member: AxisMember, across: UnitVec3): boolean =>
  bearingPressure(
    member.faces.flatMap((f) => arcPoints(f, across, cross(member.axis.direction, across))),
    [1, 0],
  ) !== undefined

/**
 * The holes or bosses a bearing load pushes on, or why it can't push there: faces that are not
 * cylindrical, a direction with a part along a hole's axis, or faces on the side away from the
 * push. The solver refuses the last two with the same rule (bearingPressure), so check catches
 * every one before a run.
 */
export const bearingGeometry = (
  target: Target,
  direction: Direction,
  geometry: LoadedGeometry,
): Result.Result<BearingGeometry, ShapeError> =>
  Result.flatMap(axisMembers(target, geometry, "bearing load", 'a "force" load'), (members) => {
    const misfit = bearingMisfit(members, direction, geometry)
    return misfit === null ? Result.succeed({ members }) : Result.fail(misfit)
  })

/** The hole or boss that holds all of `member`'s faces, for a fix that targets the whole bore. */
const wholeOf = (member: AxisMember, geometry: LoadedGeometry): string => {
  const ids = member.faces.map((f) => f.face.id)
  return (
    geometry.features.find(
      (f) => (f.kind === "hole" || f.kind === "boss") && ids.every((id) => f.faces.includes(id)),
    )?.name ?? holeExample(geometry)
  )
}

const bearingMisfit = (
  members: NonEmpty<AxisMember>,
  direction: Direction,
  geometry: LoadedGeometry,
): ShapeError | null => {
  const facesOf = (m: AxisMember) => m.faces.map((f) => f.face.id)
  const along = members.find(
    (m) => Math.abs(dot(direction.vector, m.axis.direction)) > BEARING_AXIAL_TOLERANCE,
  )
  if (along !== undefined) {
    return shapeError(
      "BearingAlongAxis",
      `A bearing load pushes across its hole only, but ${directionWords(direction)} is ${offAcross(direction.vector, along.axis.direction)} ${placeWords(facesOf(along), geometry)}.`,
      `Give it a direction perpendicular to the hole axis, e.g. "${acrossExample(along.axis.direction)}", and apply any push along the axis as a "force" load on a face.`,
    )
  }
  const missed = members.find((m) => !carries(m, direction.vector))
  if (missed !== undefined) {
    return shapeError(
      "BearingFacesMissLoad",
      `A bearing load presses within 45° of its direction, but ${placeWords(facesOf(missed), geometry)} ${missed.faces.length === 1 ? "does" : "do"} not face ${directionWords(direction)} that closely, so contact pressure there cannot carry it.`,
      `Target the whole hole, e.g. "${wholeOf(missed, geometry)}", or reverse the direction if it points the wrong way.`,
    )
  }
  return null
}
