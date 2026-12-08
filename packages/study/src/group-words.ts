import {
  type CylindricalFeature,
  type FaceId,
  type Vec3,
  dot,
  formatNumber,
  scale,
  sub,
  vecLength,
} from "@loadpath/contracts"
import { type FeatureWords, featureWords, ordinal, positionWords } from "./feature-words"
import type { NonEmpty } from "./model"
import type { Boss, HolePattern, Pocket, Recognised } from "./recognise"

/*
 * Recognised features in words, nearest feature first: "the large boss", "the large bore", "the
 * 8 bolt holes around the large bore", "the bolt hole at 2 o'clock around the large bore", "the
 * pocket next to the small boss". Patterns and pockets are groups an agent can target by handle
 * ("bolts1", "pocket2"), the way a hole is targeted as "hole1".
 */

/** A group of faces with one name: a hole pattern or a pocket. */
export interface PlaceGroup {
  /** What commands call it: "bolts1", "row1", "pocket1". */
  readonly handle: string
  /** What people read: "the 8 bolt holes around the large bore". */
  readonly words: string
  /** Each hole of a pattern by its handle; a pocket is one member. */
  readonly members: NonEmpty<{ readonly label: string; readonly faces: NonEmpty<FaceId> }>
}

export interface GroupWords {
  /** Every hole and boss feature, by handle. */
  readonly features: ReadonlyMap<string, FeatureWords>
  /** Words for each recognised boss and pocket, in their order. */
  readonly bosses: readonly string[]
  readonly pockets: readonly string[]
  readonly groups: readonly PlaceGroup[]
}

/** Two bosses differ in size when their diameters differ by more than this fraction. */
const SIZE_STEP = 0.05

const bossNames = (bosses: readonly Boss[]): readonly string[] => {
  if (bosses.length === 1) return ["the boss"]
  const [a, b] = bosses
  if (bosses.length === 2 && a !== undefined && b !== undefined) {
    if (Math.abs(a.radius - b.radius) > SIZE_STEP * Math.max(a.radius, b.radius))
      return a.radius > b.radius
        ? ["the large boss", "the small boss"]
        : ["the small boss", "the large boss"]
  }
  return positionWords(bosses.map((x) => x.origin)).map((p) => `the ${p} boss`)
}

/** "the large boss" → "the large bore". */
const boreOf = (boss: string): string => boss.replace(/boss$/, "bore")

const mm = (n: number) => `${formatNumber(n, 3)} mm`

/**
 * The words of each hole in a pattern, and of the pattern itself. `apart` tells it from a pattern
 * that would otherwise read the same: a place word for a row ("front"), the circle's size for a
 * bolt circle.
 */
const patternWords = (
  p: HolePattern,
  anchorWords: (b: Boss) => string,
  host: (f: CylindricalFeature) => string | null,
  apart: string | null,
): { readonly group: string; readonly holes: readonly string[] } => {
  const n = p.holes.length
  const plate = p.holes[0] === undefined ? null : host(p.holes[0])
  const inPlate = plate === null ? "in the part" : `in the ${plate}`
  if (p.kind === "row") {
    const rowOf = `${apart === null ? "" : `${apart} `}row of ${n}`
    return {
      group: `the ${rowOf} holes ${inPlate}`,
      holes: p.holes.map((_, i) => `hole ${i + 1} of the ${rowOf} ${inPlate}`),
    }
  }
  const circle = `the ${mm(p.diameter)} circle`
  const where =
    p.anchor === null
      ? `on ${circle} ${inPlate}`
      : apart === null
        ? `around ${anchorWords(p.anchor)}`
        : `on ${circle} around ${anchorWords(p.anchor)}`
  return {
    group: `the ${n} bolt holes ${where}`,
    holes: p.holes.map((_, i) => {
      const hour = p.hours?.[i]
      return hour === undefined
        ? `bolt hole ${i + 1} of ${n} ${where}`
        : `the bolt hole at ${hour} o'clock ${where}`
    }),
  }
}

/** Patterns' words, each pattern told apart from any that would read the same. */
const allPatternWords = (
  patterns: readonly HolePattern[],
  anchorWords: (b: Boss) => string,
  host: (f: CylindricalFeature) => string | null,
) => {
  const plain = patterns.map((p) => patternWords(p, anchorWords, host, null))
  return patterns.map((p, i) => {
    const twins = plain.flatMap((x, j) => (x.group === plain[i]?.group ? [j] : []))
    if (twins.length < 2) return plain[i] ?? { group: "", holes: [] }
    const where = positionWords(twins.map((j) => centreOf(patterns[j] ?? p)))
    return patternWords(
      p,
      anchorWords,
      host,
      p.kind === "row" ? (where[twins.indexOf(i)] ?? "") : "",
    )
  })
}

const centreOf = (p: HolePattern): Vec3 =>
  p.kind === "circle" ? p.centre : (p.holes[0]?.axis.origin ?? [0, 0, 0])

/** From the boss's axis, not its centre: pockets either side of a thin boss are equally near. */
const distance = (p: Pocket, b: Boss) => {
  const v = sub(p.centroid, b.origin)
  return vecLength(sub(v, scale(b.direction, dot(v, b.direction))))
}

/** Pockets by the boss nearest each ("the 2nd pocket from the large boss"), else by place. */
const pocketNames = (
  pockets: readonly Pocket[],
  bosses: readonly Boss[],
  bossWords: readonly string[],
): readonly string[] => {
  if (pockets.length === 1) return ["the pocket"]
  const anchored = pockets.map((p) => {
    const nearest = bosses
      .map((b, i) => ({ i, d: distance(p, b) }))
      .toSorted((x, y) => x.d - y.d)[0]
    if (nearest === undefined) return null
    const boss = bosses[nearest.i]
    if (boss === undefined) return null
    const rank = pockets.filter((q) => distance(q, boss) < nearest.d - 1e-9).length + 1
    const words = bossWords[nearest.i] ?? "the boss"
    return rank === 1 ? `the pocket next to ${words}` : `the ${ordinal(rank)} pocket from ${words}`
  })
  const said = anchored.filter((w): w is string => w !== null)
  if (said.length === pockets.length && new Set(said).size === said.length) return said
  return positionWords(pockets.map((p) => p.centroid)).map((w) =>
    w.includes(" from ") ? `the ${w.replace(" from", " pocket from")}` : `the ${w} pocket`,
  )
}

const nonEmpty = <A>(items: readonly A[]): NonEmpty<A> | null => {
  const [first, ...rest] = items
  return first === undefined ? null : [first, ...rest]
}

/**
 * Words for every hole and boss, recognised or not, and the groups agents can target. `host`
 * names the plate a feature sits in ("base"), or null when it has none.
 */
export const groupWords = (
  recognised: Recognised,
  round: readonly CylindricalFeature[],
  host: (f: CylindricalFeature) => string | null,
): GroupWords => {
  const { bosses, patterns, pockets } = recognised
  const bossWords = bossNames(bosses)
  const wordsOf = (b: Boss) => bossWords[bosses.indexOf(b)] ?? "the boss"
  const anchor = (b: Boss) => (b.bores.length > 0 ? boreOf(wordsOf(b)) : wordsOf(b))
  const named = new Map<string, FeatureWords>()

  bosses.forEach((b) => {
    const w = wordsOf(b)
    for (const f of b.features) named.set(f.name, { full: w, short: w })
    b.bores.forEach((h, i) => {
      const words = i === 0 ? boreOf(w) : `the ${mm(h.diameter)} hole in ${boreOf(w)}`
      named.set(h.name, { full: words, short: words })
    })
  })

  const said = allPatternWords(patterns, anchor, host)
  patterns.forEach((p, i) => {
    p.holes.forEach((h, k) => {
      const full = said[i]?.holes[k] ?? ""
      // "the bolt hole at 2 o'clock", where only one pattern could be meant.
      const short =
        patterns.length > 1
          ? full
          : full.replace(p.kind === "row" ? / in the .*$/ : / (around|on) .*$/, "")
      named.set(h.name, { full, short })
    })
  })

  // Everything else as before: by where it is in its plate.
  const rest = round.filter((f) => !named.has(f.name))
  for (const [name, w] of featureWords(rest, host)) named.set(name, w)

  const pocketWords = pocketNames(pockets, bosses, bossWords)
  const handles = { circle: 0, row: 0 }
  const groups: PlaceGroup[] = []
  patterns.forEach((p, i) => {
    const members = nonEmpty(p.holes.map((h) => ({ label: h.name, faces: h.faces })))
    if (members === null) return
    handles[p.kind] += 1
    groups.push({
      handle: `${p.kind === "circle" ? "bolts" : "row"}${handles[p.kind]}`,
      words: said[i]?.group ?? "",
      members,
    })
  })
  pockets.forEach((p, i) => {
    const faces = nonEmpty([...p.faces].toSorted())
    if (faces === null) return
    const handle = `pocket${i + 1}`
    groups.push({
      handle,
      words: pocketWords[i] ?? "the pocket",
      members: [{ label: handle, faces }],
    })
  })
  return { features: named, bosses: bossWords, pockets: pocketWords, groups }
}
