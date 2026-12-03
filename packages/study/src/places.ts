import type {
  Box,
  CylindricalFeature,
  EdgeInfo,
  FaceId,
  FaceInfo,
  Feature,
  GeometryIndex,
  Vec3,
} from "@loadpath/contracts"
import { formatCoordinate as mm, formatPoint as point } from "@loadpath/contracts"

/*
 * Place names in engineers' words: "the top of the base", "the inside corner between the base and
 * the wall", "the edge of hole1 on the top of the base". Verdicts, singularity reports and probes
 * use them so people find the place without coordinates or face ids.
 *
 * A PlaceName can only be made here, and nothing here ever spells a face id: every face has a
 * description in words, down to "the +Z face at z = 12 mm" for a face with no better name.
 */

declare const placeNameBrand: unique symbol
/** Words for a place on the part. Never contains a face id. */
export type PlaceName = string & { readonly [placeNameBrand]: true }

const place = (words: string): PlaceName => words as PlaceName

type Axis = 0 | 1 | 2
const AXES: readonly Axis[] = [0, 1, 2]
const AXIS_LETTER = ["x", "y", "z"] as const

/** A thin slab of the part between two opposite planar faces: a base, wall, tab or plate. */
interface Plate {
  readonly axis: Axis
  /** Slab extent along the axis. */
  readonly lo: number
  readonly hi: number
  /** Union of the slab faces' boxes. */
  readonly box: Box
  readonly name: string
}

interface FaceRole {
  readonly words: string
  readonly plate: Plate | null
  /** True for fillets and rounds: an edge along one is named after the blend itself. */
  readonly blend?: true
}

/** Words for every face of one geometry, derived once. */
export interface PartPlaces {
  readonly faces: ReadonlyMap<FaceId, FaceRole>
  readonly holes: readonly CylindricalFeature[]
  readonly cylinders: ReadonlyMap<FaceId, CylindricalFeature>
}

const axisOf = (n: Vec3): { axis: Axis; sign: 1 | -1 } | null => {
  for (const axis of AXES)
    if (Math.abs(n[axis]) > 0.999) return { axis, sign: n[axis] > 0 ? 1 : -1 }
  return null
}

const signed = (axis: Axis, sign: 1 | -1) =>
  `${sign > 0 ? "+" : "−"}${AXIS_LETTER[axis].toUpperCase()}`

const overlap = (a: Box, b: Box, axis: Axis, tol: number): boolean =>
  AXES.filter((i) => i !== axis).every(
    (i) => Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]) > tol,
  )

const vec3 = (f: (i: Axis) => number): Vec3 => [f(0), f(1), f(2)]

const union = (boxes: readonly Box[]): Box => ({
  min: vec3((i) => Math.min(...boxes.map((b) => b.min[i]))),
  max: vec3((i) => Math.max(...boxes.map((b) => b.max[i]))),
})

interface AxisPlane {
  readonly face: FaceInfo
  readonly axis: Axis
  readonly sign: 1 | -1
  readonly level: number
}

const inPlaneExtent = (box: Box, axis: Axis): number =>
  Math.min(...AXES.filter((i) => i !== axis).map((i) => box.max[i] - box.min[i]))

/**
 * Find thin slabs: a planar face and the nearest opposite face behind it, overlapping in plan,
 * closer together than half the smaller in-plane size. Faces linked this way form one plate.
 */
const findPlates = (planes: readonly AxisPlane[], tol: number) => {
  const parent = new Map<FaceId, FaceId>()
  const find = (id: FaceId): FaceId => {
    let root = id
    while (parent.get(root) !== undefined && parent.get(root) !== root)
      root = parent.get(root) ?? root
    return root
  }
  const pairs: [AxisPlane, AxisPlane][] = []
  for (const a of planes) {
    const behind = planes
      .filter((b) => b.axis === a.axis && b.sign === -a.sign)
      .map((b) => ({ b, t: (a.level - b.level) * a.sign }))
      .filter(({ b, t }) => t > tol && overlap(a.face.bbox, b.face.bbox, a.axis, tol))
      .toSorted((x, y) => x.t - y.t)[0]
    if (behind === undefined) continue
    const size = Math.min(
      inPlaneExtent(a.face.bbox, a.axis),
      inPlaneExtent(behind.b.face.bbox, a.axis),
    )
    if (behind.t > 0.5 * size) continue
    pairs.push([a, behind.b])
  }
  for (const [a, b] of pairs) {
    parent.set(a.face.id, find(a.face.id))
    parent.set(b.face.id, find(b.face.id))
    parent.set(find(a.face.id), find(b.face.id))
  }
  const groups = new Map<FaceId, AxisPlane[]>()
  for (const [a, b] of pairs) {
    for (const p of [a, b]) {
      const root = find(p.face.id)
      const list = groups.get(root) ?? []
      if (!list.includes(p)) list.push(p)
      groups.set(root, list)
    }
  }
  return [...groups.values()].map((members) => {
    const axis = members[0]?.axis ?? 2
    const levels = members.map((m) => m.level)
    return {
      axis,
      lo: Math.min(...levels),
      hi: Math.max(...levels),
      box: union(members.map((m) => m.face.bbox)),
      members,
    }
  })
}

const centre = (p: { box: Box }, i: Axis) => (p.box.min[i] + p.box.max[i]) / 2

/** Base, wall(s), tab(s), or "plate" when the part is one plate. */
const namePlates = (
  plates: readonly ReturnType<typeof findPlates>[number][],
  part: Box,
  tol: number,
): Plate[] => {
  if (plates.length === 1) return plates.map((p) => ({ ...p, name: "plate" }))
  const partCentre = (i: Axis) => (part.min[i] + part.max[i]) / 2
  const side = (p: { box: Box; axis: Axis }) =>
    signed(p.axis, centre(p, p.axis) >= partCentre(p.axis) ? 1 : -1)
  const horizontal = plates.filter((p) => p.axis === 2).toSorted((a, b) => a.lo - b.lo)
  const vertical = plates.filter((p) => p.axis !== 2)
  const named: Plate[] = []
  const [lowest, ...higher] = horizontal
  const hasBase = lowest !== undefined && lowest.lo <= part.min[2] + tol
  if (lowest !== undefined && hasBase) named.push({ ...lowest, name: "base" })
  const tabs = hasBase ? higher : horizontal
  tabs.forEach((p) =>
    named.push({ ...p, name: tabs.length === 1 ? "tab" : `tab at ${mm(p.hi)} mm height` }),
  )
  vertical.forEach((p) =>
    named.push({ ...p, name: vertical.length === 1 ? "wall" : `${side(p)} wall` }),
  )
  return named
}

const within = (v: number, lo: number, hi: number, tol: number) => v >= lo - tol && v <= hi + tol

/** The role of a planar face relative to the plates: a main face or an end face of one. */
const plateRole = (
  p: AxisPlane,
  plates: readonly Plate[],
  part: Box,
  tol: number,
): FaceRole | null => {
  const box = p.face.bbox
  for (const plate of plates) {
    const inside = AXES.every(
      (i) =>
        within(box.min[i], plate.box.min[i], plate.box.max[i], tol) &&
        within(box.max[i], plate.box.min[i], plate.box.max[i], tol),
    )
    if (!inside) continue
    const the = `the ${plate.name}`
    if (p.axis === plate.axis) {
      const onSurface = Math.abs(p.level - plate.lo) <= tol || Math.abs(p.level - plate.hi) <= tol
      if (!onSurface) continue
      if (plate.axis === 2)
        return { words: `the ${p.sign > 0 ? "top" : "underside"} of ${the}`, plate }
      if (plate.name === "plate")
        return { words: `the ${signed(p.axis, p.sign)} face of ${the}`, plate }
      const towardCentre = ((part.min[p.axis] + part.max[p.axis]) / 2 - p.level) * p.sign > 0
      return { words: `the ${towardCentre ? "inner" : "outer"} face of ${the}`, plate }
    }
    // An end face: perpendicular to the plate, spanning just its thickness.
    if (
      !within(box.min[plate.axis], plate.lo, plate.hi, tol) ||
      !within(box.max[plate.axis], plate.lo, plate.hi, tol)
    )
      continue
    if (p.axis === 2) return { words: `the ${p.sign > 0 ? "top" : "bottom"} of ${the}`, plate }
    return { words: `the ${signed(p.axis, p.sign)} end of ${the}`, plate }
  }
  return null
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
  index: GeometryIndex,
  features: readonly Feature[],
  part: Box,
  diagonal: number,
): PartPlaces => {
  const tol = Math.max(1e-3 * diagonal, 1e-6)
  const planes: AxisPlane[] = index.faces.flatMap((face) => {
    if (face.kind !== "plane" || face.normal === undefined) return []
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
  // Planar faces first: fillets are named after the plates of their neighbours.
  for (const p of planes) {
    const role = plateRole(p, plates, part, tol)
    const words =
      role?.words ??
      extreme.get(p.face.id) ??
      `the ${signed(p.axis, p.sign)} face at ${AXIS_LETTER[p.axis]} = ${mm(p.level)} mm`
    roles.set(p.face.id, { words, plate: role?.plate ?? null })
  }
  for (const face of index.faces) {
    if (roles.has(face.id)) continue
    const feature = cylinders.get(face.id)
    if (feature !== undefined) {
      roles.set(face.id, {
        words:
          feature.kind === "hole" ? `the bore of ${feature.name}` : `the side of ${feature.name}`,
        plate: null,
      })
      continue
    }
    if (face.kind === "plane") {
      roles.set(face.id, { words: `the sloped face at ${point(face.centroid)}`, plate: null })
      continue
    }
    if (face.kind === "cylinder" && face.radius !== undefined) {
      const r = mm(face.radius)
      const neighbours = [
        ...new Set(face.adjacent.flatMap((id) => roles.get(id)?.plate?.name ?? [])),
      ]
      const between =
        neighbours.length === 2 ? ` between the ${neighbours[0]} and the ${neighbours[1]}` : ""
      roles.set(face.id, {
        words:
          face.concave === true
            ? `the R${r} mm fillet${between || ` at ${point(face.centroid)}`}`
            : `the R${r} mm rounded edge${between || ` at ${point(face.centroid)}`}`,
        plate: null,
        blend: true,
      })
      continue
    }
    roles.set(face.id, { words: `the curved face at ${point(face.centroid)}`, plate: null })
  }
  return {
    faces: roles,
    holes: features.filter((f): f is CylindricalFeature => f.kind === "hole"),
    cylinders,
  }
}

const words = (places: PartPlaces, face: FaceId): string =>
  places.faces.get(face)?.words ?? "a face of the part"

/** Words for one face. */
export const faceName = (places: PartPlaces, face: FaceId): PlaceName => place(words(places, face))

/** Words for the edge between two faces. */
export const edgeName = (places: PartPlaces, edge: EdgeInfo): PlaceName => {
  const [a, b] = edge.faces
  if (a === undefined || b === undefined) return place("an edge of the part")
  const plateA = places.faces.get(a)?.plate
  const plateB = places.faces.get(b)?.plate
  if (edge.sharpConcave) {
    return plateA && plateB && plateA !== plateB
      ? place(`the inside corner between the ${plateA.name} and the ${plateB.name}`)
      : place(`the inside corner between ${words(places, a)} and ${words(places, b)}`)
  }
  // Along a fillet or round, the blend itself is the place.
  const blend = [a, b].find((f) => places.faces.get(f)?.blend === true)
  if (blend !== undefined) return place(words(places, blend))
  const holeA = places.cylinders.get(a)
  const holeB = places.cylinders.get(b)
  if (holeA !== undefined && holeA !== holeB && holeB === undefined)
    return place(`the edge of ${holeA.name} on ${words(places, b)}`)
  if (holeB !== undefined && holeA === undefined)
    return place(`the edge of ${holeB.name} on ${words(places, a)}`)
  return place(`the edge between ${words(places, a)} and ${words(places, b)}`)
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

/** Words for a point on a face; names a hole within `near` mm of its rim ("…, next to hole1"). */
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
  return place(hole === undefined ? base : `${base}, next to ${hole.h.name}`)
}

/** For a point away from every surface (inside the material). */
export const insideThePart: PlaceName = place("inside the part")
