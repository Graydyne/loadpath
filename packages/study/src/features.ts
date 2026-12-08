import {
  type AxisLabel,
  type Box,
  type CylindricalFeature,
  type FaceId,
  type FaceInfo,
  type Feature,
  type GeometryIndex,
  type PlanarFeature,
  type PlaneFace,
  type Vec3,
  axisVector,
  cross,
  dot,
  normalise,
  scale,
  sub,
  add,
  vecLength,
} from "@loadpath/contracts"
import type { FaceRef, MatchSignature, NonEmpty } from "./model"
import { type DrawnFaces, NO_DRAWN_FACES } from "./drawn"
import { type PartPlaces, derivePlaces } from "./places"

/** The face with id `name`, when `name` is one of this geometry's face ids. */
export const faceNamed = (geometry: LoadedGeometry, name: string): FaceInfo | undefined => {
  const faces: ReadonlyMap<string, FaceInfo> = geometry.faces
  return faces.get(name)
}

/** A geometry index plus everything derived from it once at load time. */
export interface LoadedGeometry {
  readonly index: GeometryIndex
  readonly features: readonly Feature[]
  readonly faces: ReadonlyMap<FaceId, FaceInfo>
  /** Diagonal of the overall bounding box, mm. The length scale for every tolerance. */
  readonly diagonal: number
  /** Every face described in words ("the top of the base"), for verdicts and reports. */
  readonly places: PartPlaces
  /** The triangles each face is drawn with, for measuring freeform faces (empty if unknown). */
  readonly drawn: DrawnFaces
}

const PARALLEL_COS = Math.cos((0.5 * Math.PI) / 180)
const FACING_COS = Math.cos((1 * Math.PI) / 180)
/** Fraction of a full cylinder's lateral area a group must cover to count as a hole or boss. */
const MIN_COVERAGE = 0.6

const EXTREME_FACES: readonly { readonly axis: AxisLabel; readonly name: string }[] = [
  { axis: "+Z", name: "face.top" },
  { axis: "-Z", name: "face.bottom" },
  { axis: "+X", name: "face.+X" },
  { axis: "-X", name: "face.-X" },
  { axis: "+Y", name: "face.+Y" },
  { axis: "-Y", name: "face.-Y" },
]

/** Accepted spellings for extreme faces besides their canonical names. */
export const FEATURE_ALIASES: Readonly<Record<string, string>> = {
  "face.+Z": "face.top",
  "face.-Z": "face.bottom",
  "face.+z": "face.top",
  "face.-z": "face.bottom",
}

const vec3 = (f: (i: 0 | 1 | 2) => number): Vec3 => [f(0), f(1), f(2)]

const unionBox = (boxes: readonly Box[]): Box => ({
  min: vec3((i) => Math.min(...boxes.map((b) => b.min[i]))),
  max: vec3((i) => Math.max(...boxes.map((b) => b.max[i]))),
})

const boxDiagonal = (box: Box): number => vecLength(sub(box.max, box.min))

const weightedCentroid = (faces: readonly FaceInfo[]): Vec3 => {
  const area = faces.reduce((sum, f) => sum + f.area, 0)
  if (!(area > 0)) return faces[0]?.centroid ?? [0, 0, 0]
  return scale(
    faces.reduce<Vec3>((acc, f) => add(acc, scale(f.centroid, f.area)), [0, 0, 0]),
    1 / area,
  )
}

/** Make an axis direction's sign deterministic: largest component positive. */
const canonicalAxis = (direction: Vec3): Vec3 => {
  const unit = normalise(direction) ?? ([0, 0, 1] as Vec3)
  const largest = [0, 1, 2].reduce((best, i) =>
    Math.abs(unit[i] ?? 0) > Math.abs(unit[best] ?? 0) ? i : best,
  )
  return (unit[largest] ?? 0) < 0 ? scale(unit, -1) : unit
}

const distanceToLine = (point: Vec3, origin: Vec3, direction: Vec3): number =>
  vecLength(cross(sub(point, origin), direction))

/** Extent of a cylinder along its axis from its bbox (exact for axis-aligned cylinders). */
const axialLength = (box: Box, direction: Vec3, radius: number): number => {
  const i = [0, 1, 2].reduce((best, k) =>
    Math.abs(direction[k] ?? 0) > Math.abs(direction[best] ?? 0) ? k : best,
  )
  const a = Math.abs(direction[i] ?? 1)
  const extent = (box.max[i] ?? 0) - (box.min[i] ?? 0)
  return Math.max(0, (extent - 2 * radius * Math.sqrt(Math.max(0, 1 - a * a))) / a)
}

interface Cylinder {
  readonly face: FaceInfo
  readonly radius: number
  readonly origin: Vec3
  readonly direction: Vec3
  readonly concave: boolean
}

const asCylinder = (face: FaceInfo): Cylinder | null => {
  if (face.kind !== "cylinder") return null
  return {
    face,
    radius: face.radius,
    origin: face.axis.origin,
    direction: canonicalAxis(face.axis.direction),
    concave: face.concave,
  }
}

const coaxialSameRadius = (a: Cylinder, b: Cylinder, lengthTol: number): boolean =>
  a.concave === b.concave &&
  Math.abs(a.radius - b.radius) <= Math.max(1e-3 * a.radius, lengthTol) &&
  Math.abs(dot(a.direction, b.direction)) >= PARALLEL_COS &&
  distanceToLine(b.origin, a.origin, a.direction) <= lengthTol

const groupBy = <A>(items: readonly A[], same: (a: A, b: A) => boolean): A[][] => {
  const parent = items.map((_, i) => i)
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root] ?? root
    return root
  }
  items.forEach((a, i) =>
    items.forEach((b, j) => {
      if (j > i && same(a, b)) parent[find(j)] = find(i)
    }),
  )
  const groups = new Map<number, A[]>()
  items.forEach((item, i) => {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), item])
  })
  return [...groups.values()]
}

const positionKey = (p: Vec3): readonly number[] => p.map((c) => Math.round(c * 100))

const comparePositions = (a: Vec3, b: Vec3): number => {
  const ka = positionKey(a)
  const kb = positionKey(b)
  for (let i = 0; i < 3; i++) {
    const d = (ka[i] ?? 0) - (kb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

const nonEmptyIds = (faces: readonly FaceInfo[]): NonEmpty<FaceId> | null => {
  const [first, ...rest] = faces.map((f) => f.id)
  return first === undefined ? null : [first, ...rest]
}

const cylindricalFeatures = (
  faces: readonly FaceInfo[],
  lengthTol: number,
): CylindricalFeature[] => {
  const cylinders = faces.map(asCylinder).filter((c): c is Cylinder => c !== null)
  const candidates = groupBy(cylinders, (a, b) => coaxialSameRadius(a, b, lengthTol)).flatMap(
    (group) => {
      const first = group[0]
      const ids = nonEmptyIds(group.map((c) => c.face))
      if (first === undefined || ids === null) return []
      const groupFaces = group.map((c) => c.face)
      const area = groupFaces.reduce((sum, f) => sum + f.area, 0)
      const box = unionBox(groupFaces.map((f) => f.bbox))
      const length = axialLength(box, first.direction, first.radius)
      const coverage = length > 0 ? area / (2 * Math.PI * first.radius * length) : 0
      if (coverage < MIN_COVERAGE) return []
      const centroid = weightedCentroid(groupFaces)
      // Project the centroid onto the axis: the hole's centre point.
      const along = dot(sub(centroid, first.origin), first.direction)
      const origin = add(first.origin, scale(first.direction, along))
      return [
        {
          kind: first.concave ? ("hole" as const) : ("boss" as const),
          name: "",
          faces: ids,
          radius: first.radius,
          diameter: 2 * first.radius,
          axis: { origin, direction: first.direction },
          length,
          area,
          centroid: origin,
        },
      ]
    },
  )
  const named = (kind: "hole" | "boss") =>
    candidates
      .filter((c) => c.kind === kind)
      .toSorted((a, b) => comparePositions(a.centroid, b.centroid))
      .map((c, i) => ({ ...c, name: `${kind}${i + 1}` }))
  return [...named("hole"), ...named("boss")]
}

const planarFeature = (
  name: string,
  normal: Vec3,
  members: readonly FaceInfo[],
): PlanarFeature[] => {
  const ids = nonEmptyIds(members)
  return ids === null
    ? []
    : [
        {
          kind: "planar",
          name,
          faces: ids,
          normal,
          area: members.reduce((sum, f) => sum + f.area, 0),
          centroid: weightedCentroid(members),
        },
      ]
}

const planarFeatures = (faces: readonly FaceInfo[], lengthTol: number): PlanarFeature[] => {
  const planes = faces.filter((f): f is PlaneFace => f.kind === "plane")
  const facing = (axis: AxisLabel) =>
    planes.filter((f) => dot(normalise(f.normal) ?? f.normal, axisVector(axis)) >= FACING_COS)
  const extremes = EXTREME_FACES.flatMap(({ axis, name }) => {
    const candidates = facing(axis)
    const direction = axisVector(axis)
    const level = Math.max(...candidates.map((f) => dot(f.centroid, direction)))
    const top = candidates.filter((f) => dot(f.centroid, direction) >= level - lengthTol)
    return planarFeature(name, direction, top)
  })
  const groups = EXTREME_FACES.flatMap(({ axis }) =>
    planarFeature(`faces.${axis}`, axisVector(axis), facing(axis)),
  )
  return [...extremes, ...groups]
}

/**
 * Derive named features from a geometry index: holes (coaxial concave cylinders of equal radius,
 * named hole1..n by position x, then y, then z), bosses (the convex equivalent), the extreme
 * planar faces (face.top, face.bottom, face.±X, face.±Y) and all planar faces by normal
 * (faces.+Z, ...). Deterministic for a given index.
 */
export const deriveFeatures = (index: GeometryIndex): readonly Feature[] => {
  const diagonal = indexDiagonal(index)
  const lengthTol = Math.max(1e-4 * diagonal, 1e-6)
  return [...cylindricalFeatures(index.faces, lengthTol), ...planarFeatures(index.faces, lengthTol)]
}

const indexBox = (index: GeometryIndex): Box | null => {
  const boxes =
    index.bodies.length > 0 ? index.bodies.map((b) => b.bbox) : index.faces.map((f) => f.bbox)
  return boxes.length === 0 ? null : unionBox(boxes)
}

const indexDiagonal = (index: GeometryIndex): number => {
  const box = indexBox(index)
  return box === null ? 0 : boxDiagonal(box)
}

/**
 * Words for every face of a part as a snapshot carries it (its faces, features and box): the
 * same words the session says, so the app can say where an agent is working.
 */
export const placesOf = (
  faces: readonly FaceInfo[],
  features: readonly Feature[],
  box: Box,
): PartPlaces => derivePlaces({ faces }, features, box, boxDiagonal(box))

/** Load an index: derive features, place names and lookups. */
export const loadGeometry = (
  index: GeometryIndex,
  drawn: DrawnFaces = NO_DRAWN_FACES,
): LoadedGeometry => {
  const features = deriveFeatures(index)
  const box = indexBox(index) ?? { min: [0, 0, 0], max: [0, 0, 0] }
  const diagonal = boxDiagonal(box)
  return {
    index,
    features,
    faces: new Map(index.faces.map((f) => [f.id, f])),
    diagonal,
    places: placesOf(index.faces, features, box),
    drawn,
  }
}

export const signatureOf = (face: FaceInfo): MatchSignature => {
  const { area, centroid } = face
  switch (face.kind) {
    case "plane":
      return { kind: face.kind, area, centroid, normal: face.normal }
    case "cylinder":
    case "sphere":
      return { kind: face.kind, area, centroid, radius: face.radius }
    case "cone":
    case "torus":
    case "bspline":
    case "other":
      return { kind: face.kind, area, centroid }
  }
}

export const faceRefOf = (face: FaceInfo): FaceRef => ({
  id: face.id,
  fingerprint: face.fingerprint,
  signature: signatureOf(face),
})

export const featureByName = (geometry: LoadedGeometry, name: string): Feature | undefined => {
  const canonical = FEATURE_ALIASES[name] ?? name
  return geometry.features.find((f) => f.name === canonical)
}
