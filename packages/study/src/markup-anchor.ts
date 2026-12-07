import {
  type FaceId,
  type ItemId,
  type LoadpathError,
  type MarkupAnchorSnapshot,
  type MarkupOn,
  type ResultSpot,
  type Vec3,
  ItemIdSchema,
  RESULT_SPOTS,
  SelectorSchema,
  Vec3Schema,
  add,
  commandText,
  distance,
  loadpathError,
  scale,
  sub,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { itemLabel } from "./describe"
import type { LoadedGeometry } from "./features"
import {
  type Item,
  type Member,
  MemberSchema,
  type NonEmpty,
  type Study,
  findItem,
  membersFaces,
} from "./model"
import { faceNameNear, facesPlace } from "./places"
import { matchMembersKnowing } from "./match-members"
import { type TargetRematch, rematchTarget } from "./rematch"
import { resolveSelector } from "./resolve"

/*
 * Where a review note is tied, and where that is now. A note on the part keeps the faces it was
 * put on (with their fingerprints, as a target does) and the geometry they were on; on a changed
 * part it re-matches through rematch.ts, the matcher setup targets use, so a note follows a hole
 * that moved and is "gone" when its feature was deleted. A note on an item follows the item. A
 * note on a spot of the results keeps the run it was put on and goes stale with it.
 */

const Members = Schema.NonEmptyArray(MemberSchema)

export const StoredAnchorSchema = Schema.Union([
  Schema.Struct({
    on: Schema.Literal("part"),
    members: Members,
    /** The point it was put on, for a note on a point; null for a note on faces. */
    point: Schema.NullOr(Vec3Schema),
    /**
     * Fingerprints of every hole and boss face of the part it was put on: one of those is never
     * taken for this hole moved far (the matcher's "previous geometry").
     */
    round: Schema.Array(Schema.String),
    was: Schema.String,
  }),
  Schema.Struct({
    on: Schema.Literal("item"),
    item: ItemIdSchema,
    /** The item's faces when the note was put on it: where it was, if the item moves or goes. */
    members: Members,
    was: Schema.String,
  }),
  Schema.Struct({
    on: Schema.Literal("result"),
    spot: Schema.Literals(RESULT_SPOTS),
    /** finishedAt of the run it was put on. */
    run: Schema.String,
    at: Vec3Schema,
    was: Schema.String,
  }),
])
export type StoredAnchor = typeof StoredAnchorSchema.Type
type PartAnchor = Extract<StoredAnchor, { readonly on: "part" }>
type ItemAnchor = Extract<StoredAnchor, { readonly on: "item" }>
type ResultAnchor = Extract<StoredAnchor, { readonly on: "result" }>

/** A named spot of the last run, as the session found it: only a run that still fits has one. */
export interface SpotFound {
  readonly run: string
  readonly at: Vec3
  readonly place: string
}

/** What placing a note needs: the study, and the spot `on` names when it names one. */
export interface PlaceContext {
  readonly study: Study
  /** "weakest" or "max" on the current results; fails when there are none or they are stale. */
  readonly spot: (spot: ResultSpot) => Result.Result<SpotFound, LoadpathError>
}

const SPOT_WORDS: Readonly<Record<ResultSpot, string>> = {
  weakest: "the weakest spot",
  max: "the peak stress",
}

const noGeometry = (): LoadpathError =>
  loadpathError(
    "NoGeometry",
    "There is no part to put the note on.",
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

const noFaces = (id: ItemId, item: Item | undefined): LoadpathError =>
  loadpathError(
    "ItemNotFound",
    item === undefined
      ? `There is no item "${id}" in the study.`
      : `"${id}" has no faces to put a note on (gravity and ball refinements have none).`,
    'Use an item id from the study tree, a face name such as "hole1", or a point [x, y, z].',
  )

interface Area {
  readonly area: number
  readonly centroid: Vec3
}

/** The area-weighted centre of some faces. */
const centre = (parts: readonly Area[]): Vec3 => {
  const area = parts.reduce((sum, p) => sum + p.area, 0)
  if (area <= 0) return parts[0]?.centroid ?? [0, 0, 0]
  return scale(
    parts.reduce<Vec3>((acc, p) => add(acc, scale(p.centroid, p.area)), [0, 0, 0]),
    1 / area,
  )
}

/** Where members were, from their stored signatures. */
const storedCentre = (members: NonEmpty<Member>): Vec3 =>
  centre(members.flatMap((m) => m.faces.map((f) => f.signature)))

const facesCentre = (geometry: LoadedGeometry, faces: readonly FaceId[]): Vec3 =>
  centre(faces.flatMap((id) => geometry.faces.get(id) ?? []))

/** A point named by the face it is on, and the hole beside it when there is one. */
const pointPlace = (geometry: LoadedGeometry, face: FaceId, point: Vec3): string =>
  faceNameNear(geometry.places, face, point, 0.02 * geometry.diagonal)

const itemPlace = (item: Item, members: NonEmpty<Member>, geometry: LoadedGeometry): string =>
  `${itemLabel(item)} on ${facesPlace(geometry.places, membersFaces(members))}`

/** The face nearest a point. */
const faceAt = (point: Vec3, geometry: LoadedGeometry, study: Study) =>
  Result.map(
    resolveSelector(
      Schema.decodeUnknownSync(SelectorSchema)({ query: { kind: "face", near: point } }),
      { geometry, selections: study.selections },
    ),
    (ranked): NonEmpty<Member> => [ranked[0]],
  )

const roundFaces = (geometry: LoadedGeometry): readonly string[] =>
  geometry.features
    .filter((f) => f.kind !== "planar")
    .flatMap((f) => f.faces.flatMap((id) => geometry.faces.get(id)?.fingerprint ?? []))

const isSpot = (on: MarkupOn): on is ResultSpot => RESULT_SPOTS.some((spot) => spot === on)

/** Tie a new note to what `on` names, refusing a place that does not exist now. */
export const placeAnchor = (
  on: MarkupOn,
  ctx: PlaceContext,
): Result.Result<StoredAnchor, LoadpathError> => {
  if (isSpot(on))
    return Result.map(ctx.spot(on), (found): ResultAnchor => ({
      on: "result",
      spot: on,
      run: found.run,
      at: found.at,
      was: `${SPOT_WORDS[on]}, ${found.place}`,
    }))
  const study = ctx.study
  if (study.geometry.status !== "loaded") return Result.fail(noGeometry())
  const geometry = study.geometry.geometry
  const onPart = (members: NonEmpty<Member>, point: Vec3 | null, was: string): PartAnchor => ({
    on: "part",
    members,
    point,
    round: roundFaces(geometry),
    was,
  })
  if (Schema.is(Vec3Schema)(on))
    return Result.map(faceAt(on, geometry, study), (members) =>
      onPart(members, on, pointPlace(geometry, members[0].faces[0].id, on)),
    )
  // Selectors decode to tagged objects, so a string past the spot names is an item id.
  if (typeof on === "string") {
    const item = findItem(study, on)
    const target = item?.target ?? null
    if (item === undefined || target === null) return Result.fail(noFaces(on, item))
    return Result.succeed({
      on: "item",
      item: item.id,
      members: target.members,
      was: itemPlace(item, target.members, geometry),
    })
  }
  return Result.map(resolveSelector(on, { geometry, selections: study.selections }), (members) =>
    onPart(members, null, facesPlace(geometry.places, membersFaces(members))),
  )
}

// ---------------------------------------------------------------------------------------------
// Where each note is now

/** What following notes needs: the study now, and the run its results are from, if any. */
export interface FollowContext {
  readonly study: Study
  /** The last run's finishedAt and whether its results still describe the study; null: none. */
  readonly results: { readonly run: string; readonly stale: boolean } | null
}

/** Faces whose centre is closer than this (× the part's diagonal) to where it was have not moved. */
const MOVED_FRACTION = 1e-3

const asTarget = (anchor: PartAnchor) => ({
  selector: { by: "faces" as const, faces: membersFaces(anchor.members) },
  members: anchor.members,
  status: "ok" as const,
})

/** Still on the very faces it was put on: each id there now, with the same fingerprint. */
const onSameFaces = (anchor: PartAnchor, geometry: LoadedGeometry): boolean =>
  anchor.members.every((m) =>
    m.faces.every((f) => geometry.faces.get(f.id)?.fingerprint === f.fingerprint),
  )

/** Re-match every note on the part that is not on its own faces now, all together. */
const rematchAll = (
  anchors: readonly StoredAnchor[],
  study: Study,
): ReadonlyMap<PartAnchor, TargetRematch> => {
  if (study.geometry.status !== "loaded") return new Map()
  const geometry = study.geometry.geometry
  const moving = anchors.filter(
    (a): a is PartAnchor => a.on === "part" && !onSameFaces(a, geometry),
  )
  if (moving.length === 0) return new Map()
  const targets = moving.map(asTarget)
  const before = new Set(moving.flatMap((a) => a.round))
  const ctx = {
    geometry,
    selections: [],
    matcher: matchMembersKnowing(
      targets.flatMap((t) => t.members),
      geometry,
      before,
    ),
    previous: null,
  }
  return new Map(
    moving.map((anchor, i) => [anchor, rematchTarget(targets[i] ?? asTarget(anchor), ctx)]),
  )
}

/** Where members are now on `faces`: anchored when they sit where they were, else moved. */
const placedOn = (
  geometry: LoadedGeometry,
  members: NonEmpty<Member>,
  faces: readonly FaceId[],
) => {
  const before = storedCentre(members)
  const now = facesCentre(geometry, faces)
  const moved = distance(before, now) > MOVED_FRACTION * geometry.diagonal
  return {
    status: moved ? ("moved" as const) : ("anchored" as const),
    at: now,
    shift: sub(now, before),
  }
}

type PartView = Extract<MarkupAnchorSnapshot, { readonly on: "part" }>
type ItemView = Extract<MarkupAnchorSnapshot, { readonly on: "item" }>

const followPart = (
  anchor: PartAnchor,
  study: Study,
  rematched: TargetRematch | undefined,
): PartView => {
  const tie = { on: "part" as const, was: anchor.was }
  // Opened without its part: the note stays where it was put, to be checked when it is back.
  if (study.geometry.status !== "loaded")
    return {
      ...tie,
      status: "waiting",
      place: anchor.was,
      at: anchor.point ?? storedCentre(anchor.members),
    }
  const geometry = study.geometry.geometry
  if (rematched?.outcome.kind === "lost") return { ...tie, status: "gone" }
  const members = rematched?.target.members ?? anchor.members
  const faces = membersFaces(members)
  const { status, at, shift } = placedOn(geometry, anchor.members, faces)
  const where =
    anchor.point === null
      ? { place: facesPlace(geometry.places, faces), at }
      : {
          place: pointPlace(geometry, faces[0], add(anchor.point, shift)),
          at: add(anchor.point, shift),
        }
  return { ...tie, status: rematched?.outcome.kind === "ambiguous" ? "waiting" : status, ...where }
}

const followItem = (anchor: ItemAnchor, study: Study): ItemView => {
  const tie = { on: "item" as const, item: anchor.item, was: anchor.was }
  const item = findItem(study, anchor.item)
  const target = item?.target ?? null
  if (
    item === undefined ||
    target === null ||
    target.status === "lost" ||
    study.geometry.status !== "loaded"
  )
    return { ...tie, status: "gone" }
  const geometry = study.geometry.geometry
  const { status, at } = placedOn(geometry, anchor.members, membersFaces(target.members))
  return {
    ...tie,
    status: target.status === "needs-confirmation" ? "waiting" : status,
    place: itemPlace(item, target.members, geometry),
    at,
  }
}

const followResult = (
  anchor: ResultAnchor,
  results: FollowContext["results"],
): MarkupAnchorSnapshot => ({
  on: "result",
  spot: anchor.spot,
  run: anchor.run,
  status: results !== null && results.run === anchor.run && !results.stale ? "anchored" : "stale",
  was: anchor.was,
  place: anchor.was,
  at: anchor.at,
})

/** Where each anchor is now, in the order given. */
export const followAnchors = (
  anchors: readonly StoredAnchor[],
  ctx: FollowContext,
): readonly MarkupAnchorSnapshot[] => {
  const rematched = rematchAll(anchors, ctx.study)
  return anchors.map((anchor) => {
    switch (anchor.on) {
      case "part":
        return followPart(anchor, ctx.study, rematched.get(anchor))
      case "item":
        return followItem(anchor, ctx.study)
      case "result":
        return followResult(anchor, ctx.results)
    }
  })
}
