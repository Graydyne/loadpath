import {
  type FaceId,
  type FaceInfo,
  type Vec3,
  add,
  distance,
  dot,
  normalise,
  scale,
} from "@loadpath/contracts"
import { type LoadedGeometry, signatureOf } from "./features"
import type { Candidate, MatchSignature, Member, NonEmpty } from "./model"

/*
 * Where each member of a study's targets went after the geometry changed. All members are matched
 * together, so two old holes never both quietly land on one new hole and a target never takes a
 * face another member fits as well; anything less than a clear, unique match is "unsure" and
 * waits for a person or agent to confirm it.
 */

/** Below this similarity a face is not a candidate. */
const CANDIDATE_FLOOR = 0.3
/** A best match below this is a guess to confirm, however unique. */
const CONFIDENT = 0.5
/** An alternative within this fraction of the best makes the match ambiguous. */
const AMBIGUOUS_RATIO = 0.9
/** A look-alike hole or boss: radius within this fraction. */
const LOOK_ALIKE_RADIUS = 0.15

export type MemberMatch =
  | { readonly status: "matched"; readonly faces: NonEmpty<FaceInfo>; readonly score: number }
  /** A guess (`faces`, also first in `candidates`) to confirm. */
  | {
      readonly status: "unsure"
      readonly faces: NonEmpty<FaceInfo>
      readonly candidates: NonEmpty<Candidate>
    }
  | { readonly status: "lost" }

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
const relativeChange = (a: number, b: number): number => Math.abs(a - b) / Math.max(a, b, 1e-12)

/** Orientation (planes) or radius (cylinders, spheres) agreement of two signatures of one kind. */
const shapeSimilarity = (a: MatchSignature, b: MatchSignature): number => {
  if (a.kind === "plane" && b.kind === "plane") {
    const na = normalise(a.normal) ?? a.normal
    const nb = normalise(b.normal) ?? b.normal
    return clamp01((dot(na, nb) - 0.7) / 0.3)
  }
  if (
    (a.kind === "cylinder" || a.kind === "sphere") &&
    (b.kind === "cylinder" || b.kind === "sphere")
  )
    return 0.5 + 0.5 * clamp01(1 - relativeChange(a.radius, b.radius) / 0.5)
  return 1
}

/**
 * Similarity in 0..1 between two face (or face group) signatures. Kind must match; position
 * matters most (falls to zero at 20% of the part's diagonal), then orientation, area and radius.
 */
export const signatureSimilarity = (
  a: MatchSignature,
  b: MatchSignature,
  diagonal: number,
): number => {
  if (a.kind !== b.kind) return 0
  const position = clamp01(1 - distance(a.centroid, b.centroid) / Math.max(0.2 * diagonal, 1e-9))
  const area = clamp01(1 - relativeChange(a.area, b.area) / 0.5)
  return position * shapeSimilarity(a, b) * (0.5 + 0.5 * area)
}

/** The combined signature of several faces, so a hole is matched as a whole, not half by half. */
const groupSignature = (signatures: NonEmpty<MatchSignature>): MatchSignature => {
  const [first] = signatures
  if (signatures.length === 1) return first
  const area = signatures.reduce((sum, s) => sum + s.area, 0)
  const centroid =
    area > 0
      ? scale(
          signatures.reduce<Vec3>((acc, s) => add(acc, scale(s.centroid, s.area)), [0, 0, 0]),
          1 / area,
        )
      : first.centroid
  return signatures.every((s) => s.kind === first.kind)
    ? { ...first, area, centroid }
    : { kind: "other", area, centroid }
}

interface Option {
  readonly faces: NonEmpty<FaceInfo>
  readonly signature: MatchSignature
}

const keyOfIds = (ids: readonly FaceId[]): string => ids.toSorted().join(",")
const optionKey = (o: Option): string => keyOfIds(o.faces.map((f) => f.id))
/** Members with the same faces are one member, whichever targets hold them. */
export const memberKey = (member: Member): string => keyOfIds(member.faces.map((f) => f.id))

const featureOptions = (geometry: LoadedGeometry, round: boolean): readonly Option[] =>
  geometry.features.flatMap((feature) => {
    if (round && feature.kind === "planar") return []
    const [first, ...rest] = feature.faces.flatMap((id) => {
      const face = geometry.faces.get(id)
      return face === undefined ? [] : [face]
    })
    if (first === undefined) return []
    const faces: NonEmpty<FaceInfo> = [first, ...rest]
    const [sig, ...sigs] = faces.map(signatureOf)
    return sig === undefined ? [] : [{ faces, signature: groupSignature([sig, ...sigs]) }]
  })

/**
 * What a member could be now. A single face may become a whole hole or boss (a full cylinder
 * exported in two halves) as well as another single face; a group of faces matches a feature.
 */
const optionsFor = (member: Member, geometry: LoadedGeometry): readonly Option[] => {
  const features = featureOptions(geometry, member.faces.length === 1)
  if (member.faces.length > 1) return features
  const singles = geometry.index.faces.map((face) => ({
    faces: [face] as NonEmpty<FaceInfo>,
    signature: signatureOf(face),
  }))
  const keys = new Set(singles.map(optionKey))
  return [...singles, ...features.filter((f) => !keys.has(optionKey(f)))]
}

const signatureOfMember = (member: Member): MatchSignature => {
  const [first, ...rest] = member.faces
  return groupSignature([first.signature, ...rest.map((r) => r.signature)])
}

/** Every face of a member by a fingerprint no other face has, or nothing. */
const exactFaces = (member: Member, geometry: LoadedGeometry): NonEmpty<FaceInfo> | null => {
  const found = member.faces.map((ref) => {
    if (ref.fingerprint === "") return undefined
    const same = geometry.index.faces.filter((f) => f.fingerprint === ref.fingerprint)
    return same.length === 1 ? same[0] : undefined
  })
  const [first, ...rest] = found
  return first !== undefined && rest.every((f): f is FaceInfo => f !== undefined)
    ? [first, ...rest]
    : null
}

interface Scored {
  readonly option: Option
  readonly key: string
  readonly score: number
}

const overlaps = (a: readonly FaceId[], b: readonly FaceId[]): boolean =>
  a.some((id) => b.includes(id))
const idsOf = (o: Option): readonly FaceId[] => o.faces.map((f) => f.id)

const candidate = (s: Scored): Candidate => ({
  faces: [s.option.faces[0].id, ...s.option.faces.slice(1).map((f) => f.id)],
  score: s.score,
})

const unsure = (ranked: NonEmpty<Scored>): MemberMatch => ({
  status: "unsure",
  faces: ranked[0].option.faces,
  candidates: [candidate(ranked[0]), ...ranked.slice(1, 3).map(candidate)],
})

/** A hole or boss of the same size, wherever it is now. */
const lookAlike = (a: MatchSignature, b: MatchSignature): boolean =>
  (a.kind === "cylinder" || a.kind === "sphere") &&
  a.kind === b.kind &&
  relativeChange(a.radius, b.radius) <= LOOK_ALIKE_RADIUS &&
  relativeChange(a.area, b.area) <= 0.5

export interface MemberMatcher {
  readonly match: (member: Member) => MemberMatch
}

/**
 * Match every member of a study's targets against new geometry at once:
 * 1. members whose every face has a unique fingerprint stay put (score 1) and claim their faces;
 * 2. the rest are ranked by similarity over what nobody claimed, then assigned best first, one
 *    member per face; a match is "unsure" when it is weak, when the member's runner-up is nearly
 *    as good, or when giving the face to a rival member instead scores nearly as well;
 * 3. a member with no candidate left whose hole or boss has exactly one unclaimed look-alike
 *    anywhere (a hole moved far) is offered it, unsure; otherwise it is lost.
 */
export const matchMembers = (
  members: readonly Member[],
  geometry: LoadedGeometry,
  previous: LoadedGeometry | null,
): MemberMatcher =>
  matchMembersKnowing(members, geometry, new Set(previous?.index.faces.map((f) => f.fingerprint)))

/**
 * `matchMembers` when the previous geometry is not loaded, only the fingerprints of its faces
 * (`before`) that could be taken for a moved hole or boss: those are never offered as one.
 */
export const matchMembersKnowing = (
  members: readonly Member[],
  geometry: LoadedGeometry,
  before: ReadonlySet<string>,
): MemberMatcher => {
  const distinct = new Map<string, Member>()
  for (const m of members) distinct.set(memberKey(m), m)
  const results = new Map<string, MemberMatch>()
  const claims = new Map<FaceId, string>()
  const claim = (key: string, ids: readonly FaceId[]) => {
    for (const id of ids) claims.set(id, key)
  }
  const oldIds = (key: string): readonly FaceId[] => distinct.get(key)?.faces.map((f) => f.id) ?? []
  /** Taken by a member that shares no face with `key` (members that share faces may share). */
  const takenFrom = (key: string, ids: readonly FaceId[]): boolean =>
    ids.some((id) => {
      const by = claims.get(id)
      return by !== undefined && by !== key && !overlaps(oldIds(by), oldIds(key))
    })

  for (const [key, member] of distinct) {
    const exact = exactFaces(member, geometry)
    if (exact === null) continue
    results.set(key, { status: "matched", faces: exact, score: 1 })
    claim(
      key,
      exact.map((f) => f.id),
    )
  }

  const pending = [...distinct].filter(([key]) => !results.has(key))
  const ranked = new Map<string, readonly Scored[]>(
    pending.map(([key, member]) => {
      const signature = signatureOfMember(member)
      const scored = optionsFor(member, geometry)
        .map((option) => ({
          option,
          key: optionKey(option),
          score: signatureSimilarity(signature, option.signature, geometry.diagonal),
        }))
        .filter((s) => s.score >= CANDIDATE_FLOOR && !takenFrom(key, idsOf(s.option)))
        .toSorted((a, b) => b.score - a.score)
      return [key, scored]
    }),
  )
  const scoreOf = (member: string, option: string): number =>
    ranked.get(member)?.find((s) => s.key === option)?.score ?? 0

  // Best pairs first, one member per face.
  const assigned = new Map<string, Scored>()
  const pairs = [...ranked]
    .flatMap(([key, list]) => list.map((s) => ({ key, s })))
    .toSorted((a, b) => b.s.score - a.s.score)
  for (const { key, s } of pairs) {
    if (assigned.has(key) || takenFrom(key, idsOf(s.option))) continue
    assigned.set(key, s)
    claim(key, idsOf(s.option))
  }

  for (const [key, list] of ranked) {
    const mine = assigned.get(key)
    const [first] = list
    if (mine === undefined || first === undefined) continue
    const others = list.filter((s) => s !== mine)
    const order: NonEmpty<Scored> = [mine, ...others]
    const runnerUp = others[0]?.score ?? 0
    // Would the face serve a rival member as well, with this member taking the rival's face?
    const contested = [...ranked.keys()].some((rival) => {
      if (rival === key || overlaps(oldIds(rival), oldIds(key))) return false
      const theirs = assigned.get(rival)
      const now = mine.score + (theirs?.score ?? 0)
      const swapped =
        scoreOf(rival, mine.key) + (theirs === undefined ? 0 : scoreOf(key, theirs.key))
      return swapped >= AMBIGUOUS_RATIO * now
    })
    const sure = mine.score >= CONFIDENT && runnerUp < AMBIGUOUS_RATIO * mine.score && !contested
    results.set(
      key,
      sure ? { status: "matched", faces: mine.option.faces, score: mine.score } : unsure(order),
    )
  }

  // A hole or boss that found nothing near and whose place is empty now: its one unclaimed
  // look-alike that is new in this geometry, if it has exactly one.
  const unmatched = pending.filter(([key]) => !results.has(key))
  const lookAlikes = new Map(
    unmatched.map(([key, member]) => {
      const signature = signatureOfMember(member)
      const found = vacated(member, geometry)
        ? // Whole holes and bosses only, never one half of one.
          featureOptions(geometry, true).filter(
            (o) =>
              lookAlike(signature, o.signature) &&
              !idsOf(o).some((id) => claims.has(id)) &&
              !o.faces.every((f) => before.has(f.fingerprint)),
          )
        : []
      return [key, { signature, found }] as const
    }),
  )
  for (const [key, { signature, found }] of lookAlikes) {
    const [only, ...more] = dedupeOptions(found)
    const shared =
      only !== undefined &&
      [...lookAlikes].some(
        ([other, theirs]) =>
          other !== key && theirs.found.some((o) => optionKey(o) === optionKey(only)),
      )
    if (only === undefined || more.length > 0 || shared) {
      results.set(key, { status: "lost" })
      continue
    }
    const score = signatureSimilarity(signature, only.signature, geometry.diagonal)
    results.set(key, unsure([{ option: only, key: optionKey(only), score }]))
  }

  return {
    match: (member) =>
      results.get(memberKey(member)) ??
      matchMembersKnowing([member], geometry, before).match(member),
  }
}

/**
 * No curved face of the new geometry sits where one of the member's faces did (within its
 * radius): the feature went somewhere, rather than changing its kind in place (a bore exported as
 * a spline).
 */
const vacated = (member: Member, geometry: LoadedGeometry): boolean =>
  member.faces.every((ref) => {
    const s = ref.signature
    const reach = Math.max("radius" in s ? s.radius : 0, 1e-3 * geometry.diagonal)
    // Flat faces do not count: a wall's centroid can sit anywhere near a hole through it.
    return geometry.index.faces.every(
      (f) => f.kind === "plane" || distance(f.centroid, s.centroid) > reach,
    )
  })

/** Options naming the same faces once; a feature and its single face are the same choice. */
const dedupeOptions = (options: readonly Option[]): readonly Option[] => {
  const seen = new Set<string>()
  return options.filter((o) => {
    const key = optionKey(o)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
