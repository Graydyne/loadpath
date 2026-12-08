import type { CylindricalFeature, Vec3 } from "@loadpath/contracts"

/*
 * Holes and bosses in plain words: "the hole in the base", "the front hole in the base", "the
 * 3rd hole from the left in the wall". Their names ("hole1") are handles for commands, not words
 * for people.
 */

/** A hole's words in full ("the front hole in the base"), and short where its plate is said. */
export interface FeatureWords {
  readonly full: string
  readonly short: string
}

/** Ends of each axis, low then high, as someone facing the part from −Y with +Z up says them. */
const AXES = [0, 1, 2] as const

const ENDS = [
  ["left", "right"],
  ["front", "back"],
  ["lower", "upper"],
] as const

export const ordinal = (n: number): string =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`

/**
 * Where each point sits along the points' widest spread: "left", "right", "middle", "3rd from
 * the left".
 */
export const positionWords = (points: readonly Vec3[]): readonly string[] => {
  const spread = [0, 1, 2].map((axis) => {
    const at = points.map((p) => p[axis] ?? 0)
    return Math.max(...at) - Math.min(...at)
  })
  const axis = AXES.reduce((best, k) => ((spread[k] ?? 0) > (spread[best] ?? 0) ? k : best))
  const [lo, hi] = ENDS[axis]
  const order = points.map((p, i) => ({ i, at: p[axis] ?? 0 })).toSorted((a, b) => a.at - b.at)
  const out: string[] = Array.from({ length: points.length }, () => "")
  order.forEach(({ i }, rank) => {
    out[i] =
      points.length === 2
        ? rank === 0
          ? lo
          : hi
        : points.length === 3 && rank === 1
          ? "middle"
          : rank === 0
            ? lo
            : rank === points.length - 1
              ? hi
              : `${ordinal(rank + 1)} from the ${lo}`
  })
  return out
}

const positions = (group: readonly CylindricalFeature[]): readonly string[] =>
  positionWords(group.map((f) => f.axis.origin))

/**
 * Plain words for every hole and boss, by feature name. `host` names the plate a feature sits in
 * ("base"), or null when it has none.
 */
export const featureWords = (
  features: readonly CylindricalFeature[],
  host: (f: CylindricalFeature) => string | null,
): ReadonlyMap<string, FeatureWords> => {
  const groups = new Map<
    string,
    { kind: CylindricalFeature["kind"]; plate: string; group: CylindricalFeature[] }
  >()
  for (const f of features) {
    const where = host(f)
    const plate = where === null ? "the part" : `the ${where}`
    const key = `${f.kind} ${plate}`
    const g = groups.get(key) ?? { kind: f.kind, plate, group: [] }
    g.group.push(f)
    groups.set(key, g)
  }
  const out = new Map<string, FeatureWords>()
  for (const { kind, plate, group } of groups.values()) {
    const where = `${kind === "boss" ? "on" : "in"} ${plate}`
    const at = group.length === 1 ? [""] : positions(group)
    group.forEach((f, i) => {
      const position = at[i] ?? ""
      const short = position.includes(" from ")
        ? `the ${position.replace(" from", ` ${kind} from`)}`
        : `the ${position === "" ? "" : `${position} `}${kind}`
      out.set(f.name, { full: `${short} ${where}`, short })
    })
  }
  // "the front hole" in the base and in the wall: where both exist, each says its plate too, so
  // every phrase leads back to one feature (agent text appends its handle to it).
  const shorts = new Map<string, number>()
  for (const w of out.values()) shorts.set(w.short, (shorts.get(w.short) ?? 0) + 1)
  for (const [name, w] of out)
    if ((shorts.get(w.short) ?? 0) > 1) out.set(name, { full: w.full, short: w.full })
  return out
}
