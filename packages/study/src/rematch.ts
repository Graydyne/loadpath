import {
  type FaceId,
  type FaceInfo,
  type NamesSelector,
  type RematchReport,
  type Selector,
  type TargetSelector,
  add,
  sub,
  type TargetRef,
} from "@loadpath/contracts"
import { Result } from "effect"
import { type LoadedGeometry, faceRefOf } from "./features"
import { type MemberMatch, type MemberMatcher, matchMembers } from "./match-members"
import {
  type Candidate,
  type FaceRef,
  type Member,
  type NamedSet,
  type NonEmpty,
  type Target,
  membersFaces,
} from "./model"
import { type ResolveContext, resolveSelector } from "./resolve"
import { wasOf } from "./target-words"

/*
 * Re-matching a study's targets after its geometry changed: each target's members go where the
 * member matcher (match-members.ts) put them, and the target is ok only when every member is
 * surely matched. Anything else waits for selection.confirm or is lost, with what it was on in
 * words.
 */

export { signatureSimilarity } from "./match-members"

/** What re-matching needs: the new geometry, the sets re-matched so far, and the matcher. */
export interface RematchContext extends ResolveContext {
  readonly matcher: MemberMatcher
  /** The geometry the targets were set up on, when it was loaded, for naming what they were on. */
  readonly previous: LoadedGeometry | null
}

/** A matcher for every member of `targets` on `geometry`, matched together. */
export const matcherFor = (
  targets: readonly Target[],
  geometry: LoadedGeometry,
  previous: LoadedGeometry | null,
): MemberMatcher =>
  matchMembers(
    targets.flatMap((t) => t.members),
    geometry,
    previous,
  )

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
        readonly candidates: NonEmpty<Candidate>
        readonly was: string
      }
    | { readonly kind: "lost"; readonly from: readonly FaceId[]; readonly was: string }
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

/**
 * A patch after its host face moved from `before` to `members`: `on` renamed like a name, and the
 * centre carried with the face (by the move of the face's centroid), so it stays on the part of
 * the face it was on.
 */
const movedPatch = (
  selector: Extract<TargetSelector, { readonly by: "patch" }>,
  before: NonEmpty<Member>,
  members: NonEmpty<Member>,
  geometry: LoadedGeometry,
): { readonly selector: TargetSelector; readonly note?: string } => {
  const renamed = renamedSelector(selector.patch.on, members, geometry)
  const on = renamed.selector.by === "name" ? renamed.selector : selector.patch.on
  const host = geometry.faces.get(members[0].faces[0].id)
  const shift =
    host === undefined
      ? ([0, 0, 0] as const)
      : sub(host.centroid, before[0].faces[0].signature.centroid)
  const moved = Math.hypot(...shift) > 0
  const patch = { ...selector.patch, on, center: add(selector.patch.center, shift) }
  const notes = [
    ...(renamed.note === undefined ? [] : [renamed.note]),
    ...(moved ? ["the patch moved with its face"] : []),
  ]
  return {
    selector: { by: "patch", patch },
    ...(notes.length === 0 ? {} : { note: notes.join("; ") }),
  }
}

/** Rename a target's selector after its faces moved from `before` to `members`. */
export const renamedTarget = (
  selector: TargetSelector,
  before: NonEmpty<Member>,
  members: NonEmpty<Member>,
  geometry: LoadedGeometry,
): { readonly selector: TargetSelector; readonly note?: string } =>
  selector.by === "patch"
    ? movedPatch(selector, before, members, geometry)
    : renamedSelector(selector, members, geometry)

/** Rename a selector after its faces moved: to the feature with exactly these faces, else explicit ids. */
export const renamedSelector = (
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

/** A target that lost its faces: it keeps them for the record and says what they were. */
const lostTarget = (target: Target, ctx: RematchContext): TargetRematch => {
  const was = wasOf(target.members, ctx.previous)
  return {
    target: { selector: target.selector, members: target.members, status: "lost", was },
    outcome: { kind: "lost", from: faceIds(target.members), was },
  }
}

/** A target whose best guess `members` waits for confirmation among `candidates`. */
const unsureTarget = (
  target: Target,
  members: NonEmpty<Member>,
  candidates: NonEmpty<Candidate>,
  ctx: RematchContext,
): TargetRematch => {
  const was = wasOf(target.members, ctx.previous)
  return {
    target: { selector: target.selector, members, status: "needs-confirmation", was, candidates },
    outcome: { kind: "ambiguous", from: faceIds(target.members), candidates, was },
  }
}

const followNamedSet = (target: Target, set: NamedSet, ctx: RematchContext): TargetRematch => {
  const from = faceIds(target.members)
  const resolved = resolveSelector(target.selector, ctx)
  if (Result.isFailure(resolved)) return lostTarget(target, ctx)
  const members = resolved.success
  const to = faceIds(members)
  switch (set.target.status) {
    case "ok":
      return {
        target: { selector: target.selector, members, status: "ok" },
        outcome: { kind: "matched", from, to, score: 1, note: `follows named set "${set.name}"` },
      }
    case "needs-confirmation":
      // Settled when the set is: selection.confirm on the set confirms what follows it.
      return unsureTarget(target, members, [{ faces: membersFaces(members), score: 0 }], ctx)
    case "lost":
      return lostTarget(target, ctx)
  }
}

const membersOf = (infos: NonEmpty<FaceInfo>, label: string): Member => ({
  label,
  faces: dedupe(infos.map(faceRefOf)) ?? [faceRefOf(infos[0])],
})

/**
 * Re-match one stored target against new geometry. Targets naming a user set follow that set
 * (re-matched first); everything else takes its members from the matcher, and is ok only when
 * every member is surely matched.
 */
export const rematchTarget = (target: Target, ctx: RematchContext): TargetRematch => {
  const selector = target.selector
  if (selector.by === "name") {
    const set = ctx.selections.find((s) => s.name === selector.name)
    if (set !== undefined) return followNamedSet(target, set, ctx)
  }
  const from = faceIds(target.members)
  const results = target.members.map((member) => ({ member, match: ctx.matcher.match(member) }))
  const newMembers = results.flatMap(({ member, match }) =>
    match.status === "lost" ? [] : [membersOf(match.faces, member.label)],
  )
  const [firstMember, ...restMembers] = newMembers
  if (firstMember === undefined) return lostTarget(target, ctx)
  const members: NonEmpty<Member> = [firstMember, ...restMembers]
  const to = faceIds(members)
  const matches = results.map((r) => r.match)
  if (!matches.every((m) => m.status === "matched")) {
    // One member's choices when one member is unsure; else (members lost too) the whole guess.
    const unsureOnes = matches.flatMap((m) => (m.status === "unsure" ? [m] : []))
    const [only] = unsureOnes
    const candidates: NonEmpty<Candidate> =
      unsureOnes.length === 1 && only !== undefined && members.length === 1
        ? only.candidates
        : [{ faces: membersFaces(members), score: Math.min(...scores(matches)) }]
    return unsureTarget(target, members, candidates, ctx)
  }
  const score = Math.min(...scores(matches))
  const renamed = renamedTarget(selector, target.members, members, ctx.geometry)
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

const scores = (matches: readonly MemberMatch[]): readonly number[] =>
  matches.map((m) =>
    m.status === "matched" ? m.score : m.status === "unsure" ? m.candidates[0].score : 0,
  )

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
        ambiguous: [
          ...report.ambiguous,
          { target: ref, from: o.from, candidates: o.candidates, was: o.was },
        ],
      }
    case "lost":
      return { ...report, lost: [...report.lost, { target: ref, from: o.from, was: o.was }] }
  }
}
