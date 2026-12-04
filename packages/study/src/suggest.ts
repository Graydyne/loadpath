import type { CylindricalFeature, Feature, Vec3 } from "@loadpath/contracts"

/** What the advisors read: the part's derived features, its named sets and the held faces. */
export interface TargetContext {
  readonly features: readonly Feature[]
  readonly selections: readonly {
    readonly name: string
    readonly members: readonly { readonly faces: readonly string[] }[]
  }[]
  /** Faces the study's supports already hold. */
  readonly supported: readonly string[]
}

const MOUNT_SET = /mount|bolt/i
const isHole = (f: Feature): f is CylindricalFeature => f.kind === "hole"
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** Bolt holes are usually fixed: a named mount set, else the smallest holes. */
function supportTargets(ctx: TargetContext): readonly string[] {
  const set = ctx.selections.find((s) => MOUNT_SET.test(s.name))
  if (set !== undefined) return [set.members.length > 1 ? `${set.name}[*]` : set.name]
  const holes = ctx.features.filter(isHole)
  const smallest = Math.min(...holes.map((h) => h.diameter))
  return holes.filter((h) => h.diameter === smallest).map((h) => h.name)
}

/** The faces a support suggestion names. */
function supportFaces(ctx: TargetContext): readonly string[] {
  const names = new Set(supportTargets(ctx).map((n) => n.replace(/\[\*\]$/, "")))
  return [
    ...ctx.selections
      .filter((s) => names.has(s.name))
      .flatMap((s) => s.members.flatMap((m) => m.faces)),
    ...ctx.features.filter((f) => names.has(f.name)).flatMap((f) => f.faces),
  ]
}

/** A load usually goes on the hole farthest from the supports (or from where they would go). */
function loadTargets(ctx: TargetContext): readonly string[] {
  const held = new Set(ctx.supported.length > 0 ? ctx.supported : supportFaces(ctx))
  const touchesHeld = (f: Feature) => f.faces.some((face) => held.has(face))
  const anchors = ctx.features.filter(touchesHeld)
  const reach = (h: CylindricalFeature) =>
    Math.min(...anchors.map((a) => distance(a.centroid, h.centroid)))
  const farthest = ctx.features
    .filter(isHole)
    .filter((h) => !touchesHeld(h))
    .reduce<CylindricalFeature | null>(
      (best, h) => (best === null || reach(h) > reach(best) ? h : best),
      null,
    )
  return farthest === null ? [] : [farthest.name]
}

/**
 * The geometry names the Fixtures and External Loads advisors suggest for a new support or load:
 * selectors that resolve on the session, in pick order. Empty when there is nothing to suggest.
 */
export const suggestTargets = (kind: "support" | "load", ctx: TargetContext): readonly string[] =>
  kind === "support" ? supportTargets(ctx) : loadTargets(ctx)
