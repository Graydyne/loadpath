import {
  AXIS_LABELS,
  BEARING_SQUARE_SNAP,
  type RadialPoint,
  type Direction,
  type FaceId,
  type FaceInfo,
  type LoadpathErrorOf,
  type UnitVec3,
  type Vec3,
  add,
  axisVector,
  bearingPressure,
  commandNumber,
  cross,
  dot,
  formatNumber,
  formatVector,
  loadpathError,
  normalise,
  printsAsAxis,
  scale,
  sub,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadedGeometry } from "./features"
import type { NonEmpty, Target } from "./model"
import { countPlaces, faceName } from "./places"
import { listWords } from "@loadpath/text"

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

export interface BearingGeometry {
  readonly members: NonEmpty<AxisMember>
  /**
   * The load's direction turned square to every member's axis: what the solver pushes along.
   * The given direction itself when it was square already.
   */
  readonly direction: Direction
  /** How far that turned the given direction, in radians: 0 when it was square already. */
  readonly turned: number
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

export const asPlane = (face: FaceInfo): PlaneFace | null => {
  const normal = face.kind === "plane" ? normalise(face.normal) : null
  return normal === null ? null : { face, normal }
}

export const asCylinder = (face: FaceInfo): CylinderFace | null => {
  if (face.kind !== "cylinder") return null
  const direction = normalise(face.axis.direction)
  return direction === null || !(face.radius > 0)
    ? null
    : { face, axis: { origin: face.axis.origin, direction }, radius: face.radius }
}

/** Faces in words, never ids: "the bore of the left hole in the base and the top of the base". */
const placeWords = (ids: readonly FaceId[], geometry: LoadedGeometry): string => {
  const { places, moreFaces } = countPlaces(
    ids.map((id) => ({ words: faceName(geometry.places, id), faces: 1 })),
  )
  return moreFaces > 0
    ? `${places.join(", ")} and ${moreFaces} more ${moreFaces === 1 ? "face" : "faces"}`
    : listWords(places)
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

export const axisMembers = (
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
export const planeGroups = (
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

const directionWords = (d: Direction): string => d.label ?? formatVector(d.vector)

/** A direction turned square to some axes, and the angle in radians it turned through. */
interface Squared {
  readonly vector: UnitVec3
  readonly turned: number
}

/** Below this a turn is float noise: the given direction is kept as written ("+X" stays "+X"). */
const NO_TURN = 1e-12

/**
 * The unit vector nearest `v` that is square to every one of `axes`; null when `v` has no part
 * square to them (it points along an axis, or two crossed axes leave only their common normal).
 */
const squareTo = (v: UnitVec3, axes: readonly UnitVec3[]): Squared | null => {
  // An orthonormal basis of the axes' span: coaxial holes give one vector, crossed holes two.
  const basis: UnitVec3[] = []
  for (const a of axes) {
    const rest = basis.reduce<Vec3>((r, b) => sub(r, scale(b, dot(r, b))), a)
    const unit = Math.hypot(...rest) > 1e-9 ? normalise(rest) : null
    if (unit !== null) basis.push(unit)
  }
  const along = basis.reduce<Vec3>((r, b) => add(r, scale(b, dot(v, b))), [0, 0, 0])
  const across = sub(v, along)
  const vector = normalise(across)
  return vector === null
    ? null
    : { vector, turned: Math.atan2(Math.hypot(...along), Math.hypot(...across)) }
}

/**
 * A direction square to `axis` for a fix that can be pasted: the one nearest the direction given,
 * else an axis square to it, else any. An axis is written as one ("+X"), anything else as numbers.
 */
const acrossExample = (axis: UnitVec3, given: UnitVec3): string => {
  const near =
    squareTo(given, [axis])?.vector ??
    AXIS_LABELS.map(axisVector).find((v) => dot(v, axis) === 0) ??
    normalise(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  if (near === null) return '"+X"'
  const label = AXIS_LABELS.find((l) => printsAsAxis(near, axisVector(l)))
  return label === undefined ? `[${near.map((c) => commandNumber(c)).join(", ")}]` : `"${label}"`
}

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
    const square = squareTo(
      direction.vector,
      members.map((m) => m.axis.direction),
    )
    const misfit = bearingMisfit(members, direction, square, geometry)
    if (misfit !== null) return Result.fail(misfit)
    return Result.succeed(
      square === null || square.turned <= NO_TURN
        ? { members, direction, turned: 0 }
        : { members, direction: { vector: square.vector, label: null }, turned: square.turned },
    )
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

const facesOf = (m: AxisMember) => m.faces.map((f) => f.face.id)

const alongAxis = (along: AxisMember, direction: Direction, geometry: LoadedGeometry): ShapeError =>
  shapeError(
    "BearingAlongAxis",
    `A bearing load pushes across its hole only, but ${directionWords(direction)} is ${offAcross(direction.vector, along.axis.direction)} ${placeWords(facesOf(along), geometry)}.`,
    `Give it a direction perpendicular to the hole axis, e.g. ${acrossExample(along.axis.direction, direction.vector)}, and apply any push along the axis as a "force" load on a face.`,
  )

/**
 * Why a bearing load can't push `direction` on `members`, or null when it can. A direction
 * within BEARING_SQUARE_SNAP of square to the axes is judged as `square`, the direction turned
 * square to them, which is what the solver gets.
 */
const bearingMisfit = (
  members: NonEmpty<AxisMember>,
  direction: Direction,
  square: Squared | null,
  geometry: LoadedGeometry,
): ShapeError | null => {
  if (square === null || square.turned > BEARING_SQUARE_SNAP) {
    const tilt = (m: AxisMember) => Math.abs(dot(direction.vector, m.axis.direction))
    const along = members.reduce((worst, m) => (tilt(m) > tilt(worst) ? m : worst))
    return alongAxis(along, direction, geometry)
  }
  const missed = members.find((m) => !carries(m, square.vector))
  if (missed !== undefined) {
    return shapeError(
      "BearingFacesMissLoad",
      `A bearing load presses within 45° of its direction, but ${placeWords(facesOf(missed), geometry)} ${missed.faces.length === 1 ? "does" : "do"} not face ${directionWords(direction)} that closely, so contact pressure there cannot carry it.`,
      `Target the whole hole, e.g. "${wholeOf(missed, geometry)}", or reverse the direction if it points the wrong way.`,
    )
  }
  return null
}
