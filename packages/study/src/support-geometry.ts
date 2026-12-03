import {
  type FaceId,
  type FaceInfo,
  type LoadpathError,
  type SupportKind,
  type UnitVec3,
  type Vec3,
  dot,
  loadpathError,
  normalise,
} from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadedGeometry } from "./features"
import type { NonEmpty, Target } from "./model"
import { faceName } from "./places"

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
export type ShapeError = LoadpathError & {
  readonly code: "SlidingNeedsPlane" | "TargetNotCylindrical"
}

const asPlane = (face: FaceInfo): PlaneFace | null => {
  const normal = face.kind === "plane" && face.normal !== undefined ? normalise(face.normal) : null
  return normal === null ? null : { face, normal }
}

const asCylinder = (face: FaceInfo): CylinderFace | null => {
  if (face.kind !== "cylinder" || face.axis === undefined || face.radius === undefined) return null
  const direction = normalise(face.axis.direction)
  return direction === null || !(face.radius > 0)
    ? null
    : { face, axis: { origin: face.axis.origin, direction }, radius: face.radius }
}

/** The fit rule for one face, for a UI that checks a pick before it becomes a target. */
export const faceFits = (kind: SupportKind | "bearing", face: FaceInfo): boolean =>
  kind === "fixed" ? true : kind === "sliding" ? asPlane(face) !== null : asCylinder(face) !== null

/** Faces in words, never ids: "the bore of hole1 and the top of the base". */
const placeWords = (ids: readonly FaceId[], geometry: LoadedGeometry): string => {
  const words = [...new Set(ids.map((id) => faceName(geometry.places, id)))]
  const shown = words.slice(0, 3)
  const more = words.length - shown.length
  return more > 0
    ? `${shown.join(", ")} and ${more} more`
    : shown.length <= 1
      ? (shown[0] ?? "")
      : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`
}

const shapeError = (code: ShapeError["code"], message: string, fix: string): ShapeError => ({
  ...loadpathError(code, message, fix),
  code,
})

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

/** The holes or bosses a bearing load pushes on, or why the target's faces don't fit one. */
export const bearingGeometry = (
  target: Target,
  geometry: LoadedGeometry,
): Result.Result<BearingGeometry, ShapeError> =>
  Result.map(axisMembers(target, geometry, "bearing load", 'a "force" load'), (members) => ({
    members,
  }))
