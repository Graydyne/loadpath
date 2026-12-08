import type { Box, FaceId, FaceInfo, Vec3 } from "@loadpath/contracts"
import { formatCoordinate as mm } from "@loadpath/contracts"

/*
 * Plates: thin slabs between opposite flat faces, named the way people name them (the base, a
 * wall, a tab, the plate, or the beam when it is long and narrow), and the role of each flat face
 * on one ("the top of the base", "the −Y side of the beam").
 */

export type Axis = 0 | 1 | 2
export const AXES: readonly Axis[] = [0, 1, 2]
export const AXIS_LETTER = ["x", "y", "z"] as const

/** A thin slab of the part between two opposite planar faces: a base, wall, tab or plate. */
export interface Plate {
  readonly axis: Axis
  /** Slab extent along the axis. */
  readonly lo: number
  readonly hi: number
  /** Union of the slab faces' boxes. */
  readonly box: Box
  readonly name: string
}

export const axisOf = (n: Vec3): { axis: Axis; sign: 1 | -1 } | null => {
  for (const axis of AXES)
    if (Math.abs(n[axis]) > 0.999) return { axis, sign: n[axis] > 0 ? 1 : -1 }
  return null
}

export const signed = (axis: Axis, sign: 1 | -1) =>
  `${sign > 0 ? "+" : "−"}${AXIS_LETTER[axis].toUpperCase()}`

const overlap = (a: Box, b: Box, axis: Axis, tol: number): boolean =>
  AXES.filter((i) => i !== axis).every(
    (i) => Math.min(a.max[i], b.max[i]) - Math.max(a.min[i], b.min[i]) > tol,
  )

export const vec3 = (f: (i: Axis) => number): Vec3 => [f(0), f(1), f(2)]

const union = (boxes: readonly Box[]): Box => ({
  min: vec3((i) => Math.min(...boxes.map((b) => b.min[i]))),
  max: vec3((i) => Math.max(...boxes.map((b) => b.max[i]))),
})

export interface AxisPlane {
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
export const findPlates = (planes: readonly AxisPlane[], tol: number) => {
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

/** The in-plane axes of a plate, longest first. */
const inPlane = (p: { box: Box; axis: Axis }): readonly Axis[] =>
  AXES.filter((i) => i !== p.axis).toSorted(
    (a, b) => p.box.max[b] - p.box.min[b] - (p.box.max[a] - p.box.min[a]),
  )

/** A plate at least three times as long as it is wide is a beam. */
const slender = (p: { box: Box; axis: Axis }): boolean => {
  const [long, short] = inPlane(p)
  if (long === undefined || short === undefined) return false
  return p.box.max[long] - p.box.min[long] >= 3 * (p.box.max[short] - p.box.min[short])
}

/** Base, wall(s), tab(s), or "plate" when the part is one plate. */
export const namePlates = (
  plates: readonly ReturnType<typeof findPlates>[number][],
  part: Box,
  tol: number,
): Plate[] => {
  if (plates.length === 1) return plates.map((p) => ({ ...p, name: slender(p) ? "beam" : "plate" }))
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
  return distinctNames(named)
}

/**
 * Plates that would share a name ("+X wall" twice, on a frame with two rails on one side) are
 * told apart by where they are: "+X wall at x = 62.5 mm", along the first axis on which their
 * centres differ; failing that, numbered.
 */
const distinctNames = (plates: readonly Plate[]): Plate[] =>
  plates.map((plate) => {
    const twins = plates.filter((p) => p.name === plate.name)
    if (twins.length === 1) return plate
    const order: Axis[] = [plate.axis, ...AXES.filter((a) => a !== plate.axis)]
    const along = order.find(
      (i) => new Set(twins.map((p) => mm(centre(p, i)))).size === twins.length,
    )
    return {
      ...plate,
      name:
        along === undefined
          ? `${plate.name} ${twins.indexOf(plate) + 1}`
          : `${plate.name} at ${AXIS_LETTER[along]} = ${mm(centre(plate, along))} mm`,
    }
  })

const within = (v: number, lo: number, hi: number, tol: number) => v >= lo - tol && v <= hi + tol

/** The role of a planar face relative to the plates: a main face or an end face of one. */
export const plateRole = (
  p: AxisPlane,
  plates: readonly Plate[],
  part: Box,
  tol: number,
): { readonly words: string; readonly plate: Plate } | null => {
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
    // A beam's long faces are its sides; only the faces across its length are ends.
    const end = plate.name !== "beam" || p.axis === inPlane(plate)[0]
    return { words: `the ${signed(p.axis, p.sign)} ${end ? "end" : "side"} of ${the}`, plate }
  }
  return null
}
