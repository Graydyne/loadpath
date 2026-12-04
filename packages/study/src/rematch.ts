import {
  type FaceId,
  type FaceInfo,
  type RematchReport,
  type NamesSelector,
  type Selector,
  type TargetRef,
  type Vec3,
  add,
  distance,
  dot,
  normalise,
  scale,
} from "@loadpath/contracts"
import { Result } from "effect"
import { type LoadedGeometry, faceRefOf, signatureOf } from "./features"
import type { FaceRef, MatchSignature, Member, NamedSet, NonEmpty, Target } from "./model"
import { type ResolveContext, resolveSelector } from "./resolve"

/** Below this similarity a member counts as lost. */
const LOST_BELOW = 0.3
/** A runner-up within this fraction of the best makes the match ambiguous. */
const AMBIGUOUS_RATIO = 0.9

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x))
const relativeChange = (a: number, b: number): number => Math.abs(a - b) / Math.max(a, b, 1e-12)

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

interface Candidate {
  readonly faces: NonEmpty<FaceInfo>
  readonly signature: MatchSignature
}

type MemberMatch =
  | { readonly status: "matched"; readonly faces: NonEmpty<FaceInfo>; readonly score: number }
  | {
      readonly status: "ambiguous"
      readonly best: NonEmpty<FaceInfo>
      readonly candidates: readonly { readonly faces: readonly FaceId[]; readonly score: number }[]
    }
  | { readonly status: "lost" }

const uniqueExact = (ref: FaceRef, geometry: LoadedGeometry): FaceInfo | undefined => {
  if (ref.fingerprint === "") return undefined
  const exact = geometry.index.faces.filter((f) => f.fingerprint === ref.fingerprint)
  return exact.length === 1 ? exact[0] : undefined
}

/** Single faces match single faces; multi-face members (holes, face groups) match features. */
const candidatesFor = (member: Member, geometry: LoadedGeometry): readonly Candidate[] => {
  if (member.faces.length === 1) {
    return geometry.index.faces.map((face) => ({ faces: [face], signature: signatureOf(face) }))
  }
  return geometry.features.flatMap((feature) => {
    const infos = feature.faces.flatMap((id) => {
      const face = geometry.faces.get(id)
      return face === undefined ? [] : [face]
    })
    const [first, ...rest] = infos
    if (first === undefined) return []
    const faces: NonEmpty<FaceInfo> = [first, ...rest]
    const [sig, ...sigs] = faces.map(signatureOf)
    return sig === undefined ? [] : [{ faces, signature: groupSignature([sig, ...sigs]) }]
  })
}

const matchMember = (member: Member, geometry: LoadedGeometry): MemberMatch => {
  const exact = member.faces.map((ref) => uniqueExact(ref, geometry))
  const [firstExact, ...restExact] = exact
  if (firstExact !== undefined && restExact.every((f): f is FaceInfo => f !== undefined)) {
    return { status: "matched", faces: [firstExact, ...restExact], score: 1 }
  }
  const [firstRef, ...restRefs] = member.faces
  const signature = groupSignature([firstRef.signature, ...restRefs.map((r) => r.signature)])
  const ranked = candidatesFor(member, geometry)
    .map((c) => ({
      faces: c.faces,
      score: signatureSimilarity(signature, c.signature, geometry.diagonal),
    }))
    .filter((c) => c.score >= LOST_BELOW)
    .toSorted((a, b) => b.score - a.score)
  const [best, second] = ranked
  if (best === undefined) return { status: "lost" }
  if (second !== undefined && second.score >= AMBIGUOUS_RATIO * best.score) {
    return {
      status: "ambiguous",
      best: best.faces,
      candidates: ranked
        .slice(0, 3)
        .map((c) => ({ faces: c.faces.map((f) => f.id), score: c.score })),
    }
  }
  return { status: "matched", faces: best.faces, score: best.score }
}

export interface TargetRematch {
  readonly target: Target
  readonly outcome:
    | {
        readonly kind: "matched"
        readonly from: readonly FaceId[]
        readonly to: readonly FaceId[]
        readonly score: number
        readonly note?: string
      }
    | {
        readonly kind: "ambiguous"
        readonly from: readonly FaceId[]
        readonly candidates: readonly {
          readonly faces: readonly FaceId[]
          readonly score: number
        }[]
      }
    | { readonly kind: "lost"; readonly from: readonly FaceId[] }
}

const faceIds = (members: readonly Member[]): readonly FaceId[] => [
  ...new Set(members.flatMap((m) => m.faces.map((f) => f.id))),
]

const dedupe = (refs: readonly FaceRef[]): NonEmpty<FaceRef> | null => {
  const unique = refs.filter((r, i) => refs.findIndex((o) => o.id === r.id) === i)
  const [first, ...rest] = unique
  return first === undefined ? null : [first, ...rest]
}

/** A name list after its faces moved: each member by the feature with exactly its faces. */
const renamedList = (
  selector: NamesSelector,
  members: NonEmpty<Member>,
  geometry: LoadedGeometry,
  explicit: Selector,
): { readonly selector: Selector; readonly note?: string } => {
  const names = members.map((m) => {
    const ids = m.faces.map((f) => f.id)
    return geometry.features.find(
      (f) => f.faces.length === ids.length && f.faces.every((id) => ids.includes(id)),
    )?.name
  })
  const [first, ...rest] = names
  if (first === undefined || rest.some((n) => n === undefined))
    return { selector: explicit, note: "some names no longer exist; kept as explicit faces" }
  const renamed: NamesSelector = {
    by: "names",
    names: [
      { by: "name", name: first, member: null },
      ...rest.flatMap((name) =>
        name === undefined ? [] : [{ by: "name" as const, name, member: null }],
      ),
    ],
  }
  const before = selector.names.map((n) => n.name).join(", ")
  const after = renamed.names.map((n) => n.name).join(", ")
  return before === after
    ? { selector }
    : { selector: renamed, note: `"${before}" is now "${after}"` }
}

/** Rename a selector after its faces moved: to the feature with exactly these faces, else explicit ids. */
const renamedSelector = (
  selector: Selector,
  members: NonEmpty<Member>,
  geometry: LoadedGeometry,
): { readonly selector: Selector; readonly note?: string } => {
  const ids = faceIds(members)
  const [firstId, ...restIds] = ids
  if (selector.by === "query" || firstId === undefined) return { selector }
  const explicit: Selector = { by: "faces", faces: [firstId, ...restIds] }
  if (selector.by === "faces") return { selector: explicit }
  if (selector.by === "names") return renamedList(selector, members, geometry, explicit)
  const feature = geometry.features.find(
    (f) => f.faces.length === ids.length && f.faces.every((id) => ids.includes(id)),
  )
  const name = feature?.name ?? (ids.length === 1 ? firstId : null)
  if (name === null)
    return {
      selector: explicit,
      note: `"${selector.name}" no longer exists; kept as explicit faces`,
    }
  return name === selector.name
    ? { selector }
    : {
        selector: { by: "name", name, member: selector.member },
        note: `"${selector.name}" is now "${name}"`,
      }
}

const followNamedSet = (target: Target, set: NamedSet, ctx: ResolveContext): TargetRematch => {
  const from = faceIds(target.members)
  return Result.match(resolveSelector(target.selector, ctx), {
    onSuccess: (members) => ({
      target: { selector: target.selector, members, status: set.target.status },
      outcome:
        set.target.status === "ok"
          ? {
              kind: "matched",
              from,
              to: faceIds(members),
              score: 1,
              note: `follows named set "${set.name}"`,
            }
          : { kind: "ambiguous", from, candidates: [{ faces: faceIds(members), score: 0 }] },
    }),
    onFailure: () => ({ target: { ...target, status: "lost" }, outcome: { kind: "lost", from } }),
  })
}

/**
 * Re-match one stored target against new geometry. Targets naming a user set follow that set
 * (re-matched first); everything else is re-matched face by face by fingerprint similarity.
 */
export const rematchTarget = (target: Target, ctx: ResolveContext): TargetRematch => {
  const selector = target.selector
  if (selector.by === "name") {
    const set = ctx.selections.find((s) => s.name === selector.name)
    if (set !== undefined) return followNamedSet(target, set, ctx)
  }
  const from = faceIds(target.members)
  const results = target.members.map((member) => ({
    member,
    match: matchMember(member, ctx.geometry),
  }))
  if (results.every((r) => r.match.status === "lost")) {
    return { target: { ...target, status: "lost" }, outcome: { kind: "lost", from } }
  }
  const newMembers = results.flatMap(({ member, match }) => {
    const infos =
      match.status === "matched" ? match.faces : match.status === "ambiguous" ? match.best : null
    const faces = infos === null ? null : dedupe(infos.map(faceRefOf))
    return faces === null ? [] : [{ label: member.label, faces }]
  })
  const [firstMember, ...restMembers] = newMembers
  if (firstMember === undefined)
    return { target: { ...target, status: "lost" }, outcome: { kind: "lost", from } }
  const members: NonEmpty<Member> = [firstMember, ...restMembers]
  const to = faceIds(members)
  const matches = results.map((r) => r.match)
  if (!matches.every((m) => m.status === "matched")) {
    const firstAmbiguous = matches.find((m) => m.status === "ambiguous")
    const candidates =
      firstAmbiguous?.status === "ambiguous" ? firstAmbiguous.candidates : [{ faces: to, score: 0 }]
    return {
      target: { selector: target.selector, members, status: "needs-confirmation" },
      outcome: { kind: "ambiguous", from, candidates },
    }
  }
  const score = Math.min(...matches.map((m) => (m.status === "matched" ? m.score : 0)))
  const renamed = renamedSelector(selector, members, ctx.geometry)
  const relabelled: NonEmpty<Member> =
    members.length === 1 && renamed.selector.by === "name"
      ? [{ ...firstMember, label: renamed.selector.name }]
      : members
  return {
    target: { selector: renamed.selector, members: relabelled, status: "ok" },
    outcome: {
      kind: "matched",
      from,
      to,
      score,
      ...(renamed.note === undefined ? {} : { note: renamed.note }),
    },
  }
}

export const emptyReport: RematchReport = { matched: [], ambiguous: [], lost: [] }

export const addToReport = (
  report: RematchReport,
  ref: TargetRef,
  rematch: TargetRematch,
): RematchReport => {
  const o = rematch.outcome
  switch (o.kind) {
    case "matched":
      return {
        ...report,
        matched: [
          ...report.matched,
          {
            target: ref,
            from: o.from,
            to: o.to,
            score: o.score,
            ...(o.note === undefined ? {} : { note: o.note }),
          },
        ],
      }
    case "ambiguous":
      return {
        ...report,
        ambiguous: [...report.ambiguous, { target: ref, from: o.from, candidates: o.candidates }],
      }
    case "lost":
      return { ...report, lost: [...report.lost, { target: ref, from: o.from }] }
  }
}
