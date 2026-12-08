import type {
  Box,
  CylindricalFeature,
  EdgeInfo,
  FaceId,
  Feature,
  GeometryIndex,
  Vec3,
} from "@loadpath/contracts"
import { formatCoordinate as mm, formatPoint as point } from "@loadpath/contracts"
import type { PlainText } from "@loadpath/text"
import {
  type FaceRole,
  type Joins,
  blendWords,
  endWords,
  pocketRole,
  tellTwinsApart,
  unique,
} from "./face-roles"
import { type FeatureWords, positionWords } from "./feature-words"
import { type PlaceGroup, groupWords } from "./group-words"
import {
  AXIS_LETTER,
  type AxisPlane,
  axisOf,
  findPlates,
  namePlates,
  plateRole,
  signed,
} from "./plates"
import { recognise } from "./recognise"

/*
 * Place names in engineers' words: "the top of the base", "the inside corner between the base and
 * the wall", "the edge of the left hole on the top of the base". Verdicts, singularity reports and probes
 * use them so people find the place without coordinates or face ids.
 *
 * A PlaceName can only be made here, and nothing here ever spells a face id: every face has a
 * description in words, down to "the +Z face at z = 12 mm" for a face with no better name.
 */

declare const placeNameBrand: unique symbol
/** Words for a place on the part. Never contains a face id, so it is plain text for history. */
export type PlaceName = PlainText & { readonly [placeNameBrand]: true }

const place = (words: string): PlaceName =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand's one maker
  words as PlaceName

/** Words for every face of one geometry, derived once. */
export interface PartPlaces {
  readonly faces: ReadonlyMap<FaceId, FaceRole>
  readonly holes: readonly CylindricalFeature[]
  readonly cylinders: ReadonlyMap<FaceId, CylindricalFeature>
  /** Holes and bosses in plain words, by feature name: "the front hole in the base". */
  readonly features: ReadonlyMap<string, FeatureWords>
  /** Hole patterns and pockets, each targetable by its handle ("bolts1", "pocket1"). */
  readonly groups: readonly PlaceGroup[]
}

const EXTREME_WORDS: Readonly<Record<string, string>> = {
  "face.top": "the top of the part",
  "face.bottom": "the bottom of the part",
  "face.+X": "the +X side of the part",
  "face.-X": "the −X side of the part",
  "face.+Y": "the +Y side of the part",
  "face.-Y": "the −Y side of the part",
}

/** Derive words for every face. Deterministic for a given index and feature list. */
export const derivePlaces = (
  index: Pick<GeometryIndex, "faces">,
  features: readonly Feature[],
  part: Box,
  diagonal: number,
): PartPlaces => {
  const tol = Math.max(1e-3 * diagonal, 1e-6)
  const recognised = recognise(index.faces, features, diagonal)
  const bossOf = new Map<FaceId, number>()
  recognised.bosses.forEach((b, i) => {
    for (const id of b.faces) bossOf.set(id, i)
  })
  const pocketOf = new Map<FaceId, number>()
  recognised.pockets.forEach((p, i) => {
    for (const id of p.faces) pocketOf.set(id, i)
  })
  // Plates are what is left once bosses and pockets are taken out: the beam between two bosses.
  const planes: AxisPlane[] = index.faces.flatMap((face) => {
    if (face.kind !== "plane" || bossOf.has(face.id) || pocketOf.has(face.id)) return []
    const a = axisOf(face.normal)
    return a === null ? [] : [{ face, ...a, level: face.centroid[a.axis] }]
  })
  const plates = namePlates(findPlates(planes, tol), part, tol)
  const cylinders = new Map<FaceId, CylindricalFeature>()
  for (const f of features) if (f.kind !== "planar") for (const id of f.faces) cylinders.set(id, f)
  const extreme = new Map<FaceId, string>()
  for (const f of features) {
    const words = EXTREME_WORDS[f.name]
    if (f.kind === "planar" && words !== undefined && f.faces.length === 1)
      extreme.set(f.faces[0], words)
  }
  const roles = new Map<FaceId, FaceRole>()
  // Planar faces first: holes and fillets are named after the plates of their neighbours.
  for (const p of planes) {
    const role = plateRole(p, plates, part, tol)
    const words =
      role?.words ??
      extreme.get(p.face.id) ??
      `the ${signed(p.axis, p.sign)} face at ${AXIS_LETTER[p.axis]} = ${mm(p.level)} mm`
    roles.set(p.face.id, { words, plate: role?.plate ?? null })
  }
  // A hole's plate is the one most of the faces around it belong to.
  const byId = new Map(index.faces.map((f) => [f.id, f]))
  const host = (f: CylindricalFeature): string | null => {
    const counts = new Map<string, number>()
    for (const id of f.faces)
      for (const n of byId.get(id)?.adjacent ?? []) {
        const plate = roles.get(n)?.plate?.name
        if (plate !== undefined) counts.set(plate, (counts.get(plate) ?? 0) + 1)
      }
    return [...counts].toSorted((a, b) => b[1] - a[1])[0]?.[0] ?? null
  }
  const round = features.filter((f): f is CylindricalFeature => f.kind !== "planar")
  const named = groupWords(recognised, round, host)
  const full = (f: CylindricalFeature) => named.features.get(f.name)?.full ?? `the ${f.kind}`
  const bores = new Set(recognised.bosses.flatMap((b) => b.bores.map((h) => h.name)))

  for (const face of index.faces) {
    if (roles.has(face.id) || recognised.chamfers.has(face.id)) continue
    const feature = cylinders.get(face.id)
    if (feature?.kind === "hole") {
      const words = full(feature)
      roles.set(face.id, {
        words: bores.has(feature.name) ? words : `the bore of ${words}`,
        plate: null,
        owner: words,
      })
      continue
    }
    const boss = bossOf.get(face.id)
    if (boss !== undefined) {
      const w = named.bosses[boss] ?? "the boss"
      const ends = recognised.bosses[boss]?.ends
      roles.set(face.id, {
        words:
          face.kind === "plane" && ends?.has(face.id) === true
            ? endWords(face.normal, w)
            : face.kind === "cone"
              ? `the tapered side of ${w}`
              : `the side of ${w}`,
        plate: null,
        owner: w,
      })
      continue
    }
    if (feature !== undefined) {
      roles.set(face.id, { words: `the side of ${full(feature)}`, plate: null })
      continue
    }
    const pocket = pocketOf.get(face.id)
    if (pocket !== undefined)
      roles.set(
        face.id,
        pocketRole(
          face,
          recognised.pockets[pocket]?.floor ?? [],
          named.pockets[pocket] ?? "the pocket",
        ),
      )
  }

  const ownerOf = (id: FaceId): string | null => {
    const r = roles.get(id)
    if (r === undefined || r.blend === true || recognised.chamfers.has(id)) return null
    return r.owner ?? (r.plate === null ? r.words : `the ${r.plate.name}`)
  }

  // Fillets and other faces between features: named after the features they join.
  const blends: FaceId[] = []
  for (const face of index.faces) {
    if (roles.has(face.id) || recognised.chamfers.has(face.id)) continue
    // Features and plates first: a fillet runs between those, and only ends on the part's sides.
    const near = face.adjacent.flatMap((n) => {
      const r = roles.get(n)
      return r === undefined || ownerOf(n) === null ? [] : [r]
    })
    const owning = unique(near.flatMap((r) => r.owner ?? []))
    const strong = unique([
      ...owning,
      ...near.flatMap((r) => (r.plate ? `the ${r.plate.name}` : [])),
    ])
    const weak = unique(near.flatMap((r) => (r.owner === undefined && !r.plate ? r.words : [])))
    const owners = strong.length >= 2 ? strong : strong.length === 1 ? [...strong, ...weak] : []
    const [a, b] = owners
    // One neighbour names a face only when it is a feature: "the rounded edge of the large boss".
    const joins: Joins =
      a !== undefined && b !== undefined
        ? { kind: "two", a, b }
        : a !== undefined && owning.length === 1
          ? { kind: "one", of: a }
          : { kind: "none", at: point(face.centroid) }
    const blend = blendWords(face, joins)
    roles.set(face.id, { words: blend.words, plate: null, ...(blend.blend ? { blend: true } : {}) })
    if (blend.blend) blends.push(face.id)
  }
  tellTwinsApart(blends, roles, byId)

  // Chamfers last, said once by the most specific face they break: a hole, else a fillet, else
  // the largest ("the chamfer along the front R20 mm fillet where the beam meets the small boss").
  const rank = (id: FaceId) =>
    cylinders.get(id)?.kind === "hole" ? 2 : roles.get(id)?.blend === true ? 1 : 0
  const chamfers = [...recognised.chamfers].flatMap((id) => {
    const [on, by] = (byId.get(id)?.adjacent ?? [])
      .flatMap((n) => {
        const f = byId.get(n)
        const r = roles.get(n)
        return f === undefined || r === undefined || recognised.chamfers.has(n) ? [] : [{ f, r }]
      })
      .toSorted((a, b) => rank(b.f.id) - rank(a.f.id) || b.f.area - a.f.area)
    if (on === undefined) return []
    const words =
      rank(on.f.id) === 2
        ? `the chamfer around ${on.r.owner ?? on.r.words}`
        : rank(on.f.id) === 1
          ? `the chamfer along ${on.r.words}`
          : `the chamfer around ${on.r.words}`
    return [{ id, words, by: by?.r.owner ?? by?.r.words }]
  })
  // Where one name would say two or three chamfers, a position word tells them apart ("the
  // upper chamfer along …"); more than that, the second face they break.
  for (const c of chamfers) {
    const twins = chamfers.filter((o) => o.words === c.words)
    const where =
      twins.length >= 2 && twins.length <= 3
        ? positionWords(twins.map((t) => byId.get(t.id)?.centroid ?? [0, 0, 0]))[twins.indexOf(c)]
        : undefined
    const words =
      where !== undefined
        ? c.words.replace(/^the /, `the ${where} `)
        : twins.length > 1 && c.by !== undefined
          ? `${c.words}, next to ${c.by}`
          : c.words
    roles.set(c.id, { words, plate: null, blend: true })
  }

  return {
    faces: roles,
    holes: round.filter((f) => f.kind === "hole"),
    cylinders,
    features: named.features,
    groups: named.groups,
  }
}

/**
 * Any set of faces in words, for what an agent is doing ("adding a fixture on the underside of
 * the base"): a hole or boss by its plain words, else the faces' places, two at most and a count.
 */
export const facesPlace = (places: PartPlaces, faces: readonly FaceId[]): PlaceName => {
  if (faces.length === 0) return place("the part")
  // A whole pattern or pocket by its name: "the 8 bolt holes around the large bore".
  const picked = new Set(faces)
  const groups = places.groups
    .map((g) => ({ g, ids: g.members.flatMap((m) => m.faces) }))
    .filter(({ ids }) => ids.length > 1 && ids.every((id) => picked.has(id)))
    .toSorted((x, y) => y.ids.length - x.ids.length)
  const inGroup = new Map<FaceId, string>()
  for (const { g, ids } of groups)
    for (const id of ids) if (!inGroup.has(id)) inGroup.set(id, g.words)
  const say = (id: FaceId) => {
    const group = inGroup.get(id)
    if (group !== undefined) return group
    const round = places.cylinders.get(id)
    return (round && places.features.get(round.name)?.full) ?? words(places, id)
  }
  const said = [...new Set(faces.map(say))]
  const [first = "the part", second] = said
  if (second === undefined) return place(first)
  if (said.length === 2) return place(`${first} and ${second}`)
  // Count what is left in faces, not places: "and 2 more faces".
  const shown = new Set([first, second])
  const rest = faces.filter((id) => !shown.has(say(id))).length
  return place(`${first}, ${second} and ${rest} more ${rest === 1 ? "face" : "faces"}`)
}

const words = (places: PartPlaces, face: FaceId): string =>
  places.faces.get(face)?.words ?? "a face of the part"

/** Words for one face. */
export const faceName = (places: PartPlaces, face: FaceId): PlaceName => place(words(places, face))

/** Words for the edge between two faces. */
export const edgeName = (places: PartPlaces, edge: EdgeInfo): PlaceName => {
  const [a, b] = edge.faces
  if (a === undefined) return place("an edge of the part")
  // A seam: one face meets itself.
  if (b === undefined) return place(words(places, a))
  const roleA = places.faces.get(a)
  const roleB = places.faces.get(b)
  const [wordsA, wordsB] = [words(places, a), words(places, b)]
  // Out of a pocket, the edge is its rim.
  if (roleA?.pocket !== roleB?.pocket) {
    const pocket = roleA?.pocket ?? roleB?.pocket
    if (pocket !== undefined) return place(`the rim of ${pocket}`)
  }
  if (edge.sharpConcave) {
    const [ownerA, ownerB] = [roleA, roleB].map((r) =>
      r?.plate ? `the ${r.plate.name}` : r?.owner,
    )
    if (ownerA !== undefined && ownerB !== undefined && ownerA !== ownerB)
      return place(`the inside corner between ${ownerA} and ${ownerB}`)
    if (roleA?.pocket !== undefined) return place(`an inside corner of ${roleA.pocket}`)
    // Two faces of one plate, or two pieces of one face: say it once.
    return wordsA === wordsB
      ? place(`an inside corner of ${wordsA}`)
      : place(`the inside corner between ${wordsA} and ${wordsB}`)
  }
  // Along a fillet or round, the blend itself is the place.
  const blend = [a, b].find((f) => places.faces.get(f)?.blend === true)
  if (blend !== undefined) return place(words(places, blend))
  if (roleA?.pocket !== undefined) return place(`an edge of ${roleA.pocket}`)
  const holeA = places.cylinders.get(a)
  const holeB = places.cylinders.get(b)
  const short = (f: CylindricalFeature) => places.features.get(f.name)?.short ?? `the ${f.kind}`
  if (holeA !== undefined && holeA !== holeB && holeB === undefined)
    return place(`the edge of ${short(holeA)} on ${words(places, b)}`)
  if (holeB !== undefined && holeA === undefined)
    return place(`the edge of ${short(holeB)} on ${words(places, a)}`)
  return wordsA === wordsB
    ? place(`an edge of ${wordsA}`)
    : place(`the edge between ${wordsA} and ${wordsB}`)
}

/** Words for a corner where three or more faces meet, plate faces first. */
export const cornerName = (places: PartPlaces, faces: readonly FaceId[]): PlaceName => {
  const named = [...new Set(faces.map((f) => words(places, f)))]
  const ordered = [
    ...named.filter((w) => !w.endsWith("of the part")),
    ...named.filter((w) => w.endsWith("of the part")),
  ]
  const last = ordered.at(-1) ?? "the part"
  return place(
    ordered.length <= 1
      ? last
      : `the corner where ${ordered.slice(0, -1).join(", ")} and ${last} meet`,
  )
}

/** Words for a point on a face; names a hole within `near` mm of its rim ("…, next to the left hole"). */
export const faceNameNear = (
  places: PartPlaces,
  face: FaceId,
  at: Vec3,
  near: number,
): PlaceName => {
  const base = words(places, face)
  if (places.cylinders.has(face)) return place(base)
  const hole = places.holes
    .map((h) => {
      const d = h.axis.direction
      const v: Vec3 = [at[0] - h.axis.origin[0], at[1] - h.axis.origin[1], at[2] - h.axis.origin[2]]
      const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]
      const radial = Math.hypot(v[0] - along * d[0], v[1] - along * d[1], v[2] - along * d[2])
      return { h, gap: radial - h.radius, along: Math.abs(along) }
    })
    .filter((x) => x.gap <= Math.max(near, x.h.diameter) && x.along <= x.h.length / 2 + near)
    .toSorted((x, y) => x.gap - y.gap)[0]
  return place(
    hole === undefined
      ? base
      : `${base}, next to ${places.features.get(hole.h.name)?.short ?? "a hole"}`,
  )
}

/** For a point away from every surface (inside the material). */
export const insideThePart: PlaceName = place("inside the part")

/** One place in a list of faces, and how many of the listed faces it covers. */
export interface PlaceCount {
  readonly words: string
  readonly faces: number
}

/**
 * Places for a list of faces, each said once; a place picked by several faces says how many:
 * "the top of the base (2 faces)". The first `shown`, and how many faces the rest cover, so a
 * summary can end "and 4 more faces".
 */
export const countPlaces = (
  entries: readonly PlaceCount[],
  shown = 3,
): { readonly places: readonly string[]; readonly moreFaces: number } => {
  const counts = new Map<string, { picks: number; faces: number }>()
  for (const e of entries) {
    const c = counts.get(e.words) ?? { picks: 0, faces: 0 }
    counts.set(e.words, { picks: c.picks + 1, faces: c.faces + e.faces })
  }
  const all = [...counts]
  return {
    places: all
      .slice(0, shown)
      .map(([text, c]) => (c.picks > 1 ? `${text} (${c.faces} faces)` : text)),
    moreFaces: all.slice(shown).reduce((sum, [, c]) => sum + c.faces, 0),
  }
}
