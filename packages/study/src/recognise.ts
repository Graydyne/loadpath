import {
  type CylindricalFeature,
  type FaceId,
  type FaceInfo,
  type Feature,
  type Vec3,
  add,
  cross,
  dot,
  normalise,
  scale,
  sub,
  vecLength,
} from "@loadpath/contracts"

/*
 * Machined features found from face geometry and adjacency alone: bosses and their bores, hole
 * patterns (bolt circles and rows), pockets and chamfers. Only shapes, no words: feature-words.ts
 * names them. The criteria follow build123d's split between what a face is (its surface type,
 * radius, axis) and how it sits in the part (its neighbours, which side the material is on); see
 * docs/exemplars/build123d-naming.md. Deterministic for a given set of faces: nothing here reads
 * a face id's number, so a re-import that renumbers faces finds the same features.
 */

/** A raised round on an axis, with the holes down its middle. */
export interface Boss {
  readonly origin: Vec3
  /** Unit, largest component positive. */
  readonly direction: Vec3
  /** The largest radius of its round sides, mm. */
  readonly radius: number
  /** Its round sides, chamfer cones and end faces. */
  readonly faces: ReadonlySet<FaceId>
  /** Its end faces, perpendicular to the axis. */
  readonly ends: ReadonlySet<FaceId>
  /** The derived boss features on its axis. */
  readonly features: readonly CylindricalFeature[]
  /** Holes on its axis, largest first: the bore, then any counterbore's through hole. */
  readonly bores: readonly CylindricalFeature[]
}

/** Equal holes on a circle (`anchor` at its centre, when a boss is there) or along a line. */
export type HolePattern =
  | {
      readonly kind: "circle"
      /** In clock order seen along `direction` (from 12 round to 11). */
      readonly holes: readonly CylindricalFeature[]
      readonly centre: Vec3
      readonly direction: Vec3
      readonly diameter: number
      readonly anchor: Boss | null
      /** Each hole's hour on the clock face (1 to 12), or null when two holes share an hour. */
      readonly hours: readonly number[] | null
    }
  | {
      readonly kind: "row"
      /** From the low end of the row's widest axis. */
      readonly holes: readonly CylindricalFeature[]
    }

/** A recess with a floor, open on one side: every face round it rises to one rim face. */
export interface Pocket {
  readonly floor: readonly FaceId[]
  readonly faces: ReadonlySet<FaceId>
  readonly centroid: Vec3
}

export interface Recognised {
  readonly bosses: readonly Boss[]
  readonly patterns: readonly HolePattern[]
  readonly pockets: readonly Pocket[]
  /** Narrow sloped faces and cones that break an edge. */
  readonly chamfers: ReadonlySet<FaceId>
}

const PARALLEL_COS = Math.cos((0.5 * Math.PI) / 180)
const AXIS_ALIGNED = 0.999
/** Fraction of a full turn a convex round must cover to make a boss. */
const MIN_COVERAGE = 0.6
/** Fewest equal holes that make a pattern. */
const MIN_PATTERN = 3
/** A chamfer is narrower than this fraction of the part's diagonal. */
const CHAMFER_WIDTH = 0.015

const canonical = (v: Vec3): Vec3 => {
  const unit = normalise(v) ?? ([0, 0, 1] as Vec3)
  const i = [0, 1, 2].reduce((b, k) => (Math.abs(unit[k] ?? 0) > Math.abs(unit[b] ?? 0) ? k : b))
  return (unit[i] ?? 0) < 0 ? scale(unit, -1) : unit
}

const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(dot(a, b)) >= PARALLEL_COS

const offAxis = (point: Vec3, origin: Vec3, direction: Vec3): Vec3 => {
  const v = sub(point, origin)
  return sub(v, scale(direction, dot(v, direction)))
}

const radial = (point: Vec3, origin: Vec3, direction: Vec3): number =>
  vecLength(offAxis(point, origin, direction))

const extents = (f: FaceInfo): readonly number[] =>
  [0, 1, 2].map((i) => (f.bbox.max[i] ?? 0) - (f.bbox.min[i] ?? 0))

/** Fraction of a full turn a cylinder face covers, from its area and its length along the axis. */
const coverage = (f: Extract<FaceInfo, { kind: "cylinder" }>): number => {
  const d = canonical(f.axis.direction)
  const i = [0, 1, 2].reduce((b, k) => (Math.abs(d[k] ?? 0) > Math.abs(d[b] ?? 0) ? k : b))
  const a = Math.abs(d[i] ?? 1)
  const length = Math.max(
    0,
    ((extents(f)[i] ?? 0) - 2 * f.radius * Math.sqrt(Math.max(0, 1 - a * a))) / a,
  )
  return length > 0 ? f.area / (2 * Math.PI * f.radius * length) : 0
}

const comparePoints = (a: Vec3, b: Vec3): number => {
  for (let i = 0; i < 3; i++) {
    const d = Math.round((a[i] ?? 0) * 100) - Math.round((b[i] ?? 0) * 100)
    if (d !== 0) return d
  }
  return 0
}

interface Context {
  readonly faces: readonly FaceInfo[]
  readonly byId: ReadonlyMap<FaceId, FaceInfo>
  readonly tol: number
}

// ---------------------------------------------------------------------------------------------
// Bosses

const findBosses = (ctx: Context, round: readonly CylindricalFeature[]): Boss[] => {
  const { faces, byId, tol } = ctx
  const onAxis = (origin: Vec3, direction: Vec3, point: Vec3, d: Vec3) =>
    parallel(direction, d) && radial(point, origin, direction) <= tol
  // Seeds: boss features and convex round faces that go most of the way round.
  const seeds = [
    ...round
      .filter((f) => f.kind === "boss")
      .map((f) => ({ origin: f.axis.origin, d: f.axis.direction })),
    ...faces.flatMap((f) =>
      f.kind === "cylinder" && !f.concave && coverage(f) >= MIN_COVERAGE
        ? [{ origin: f.axis.origin, d: canonical(f.axis.direction) }]
        : [],
    ),
  ]
  const axes: { origin: Vec3; d: Vec3 }[] = []
  for (const s of seeds) if (!axes.some((a) => onAxis(a.origin, a.d, s.origin, s.d))) axes.push(s)
  const holeFaces = new Set(round.filter((f) => f.kind === "hole").flatMap((f) => f.faces))
  return axes.flatMap(({ origin, d }) => {
    const sides = faces.filter(
      (f) =>
        (f.kind === "cylinder" &&
          !f.concave &&
          onAxis(origin, d, f.axis.origin, f.axis.direction)) ||
        (f.kind === "cone" && !f.concave && onAxis(origin, d, f.axis.origin, f.axis.direction)),
    )
    const radius = Math.max(...sides.map((f) => (f.kind === "cylinder" ? f.radius : 0)))
    const sideIds = new Set(sides.map((f) => f.id))
    const ends = faces.filter(
      (f) =>
        f.kind === "plane" &&
        parallel(f.normal, d) &&
        radial(f.centroid, origin, d) <= tol &&
        Math.max(...extents(f)) <= 2 * radius + 2 * tol &&
        f.adjacent.some((n) => sideIds.has(n)),
    )
    const own = new Set([...sideIds, ...ends.map((f) => f.id)])
    const bores = round
      .filter((f) => f.kind === "hole" && onAxis(origin, d, f.axis.origin, f.axis.direction))
      .toSorted((a, b) => b.radius - a.radius)
    // The whole part is a tube or a pin, not a boss on something.
    const outside = [...own].some((id) =>
      (byId.get(id)?.adjacent ?? []).some((n) => !own.has(n) && !holeFaces.has(n)),
    )
    if (!outside) return []
    return [
      {
        origin: add(origin, scale(d, dot(sub(sides[0]?.centroid ?? origin, origin), d))),
        direction: d,
        radius,
        faces: own,
        ends: new Set(ends.map((f) => f.id)),
        features: round.filter(
          (f) => f.kind === "boss" && onAxis(origin, d, f.axis.origin, f.axis.direction),
        ),
        bores,
      },
    ]
  })
}

// ---------------------------------------------------------------------------------------------
// Hole patterns

/** A view of the axis's clock face: 12 o'clock up, 3 o'clock right. Null off the main axes. */
const clockFrame = (d: Vec3): { readonly up: Vec3; readonly right: Vec3 } | null => {
  // Seen from above for a vertical axis, from the front (−Y) for Y, from +X for X.
  if (Math.abs(d[2]) >= AXIS_ALIGNED) return { up: [0, 1, 0], right: [1, 0, 0] }
  if (Math.abs(d[1]) >= AXIS_ALIGNED) return { up: [0, 0, 1], right: [1, 0, 0] }
  if (Math.abs(d[0]) >= AXIS_ALIGNED) return { up: [0, 0, 1], right: [0, 1, 0] }
  return null
}

/** Clockwise angle from 12 o'clock, degrees in [0, 360). */
const clockAngle = (v: Vec3, d: Vec3): number => {
  const frame = clockFrame(d)
  const up = frame?.up ?? normalise(cross(d, [1, 0, 0])) ?? [0, 1, 0]
  const right = frame?.right ?? cross(up, d)
  const a = (Math.atan2(dot(v, right), dot(v, up)) * 180) / Math.PI
  return (a + 360) % 360
}

/** Gaps between sorted angles are equal, but for at most one longer gap (a partial circle). */
const evenlySpaced = (angles: readonly number[]): boolean => {
  const sorted = angles.toSorted((a, b) => a - b)
  const gaps = sorted.map((a, i) => ((sorted[(i + 1) % sorted.length] ?? a) - a + 360) % 360 || 360)
  const step = gaps.toSorted((a, b) => a - b)[0] ?? 0
  return step > 1 && gaps.filter((g) => Math.abs(g - step) > 1).length <= 1
}

const circle = (
  holes: readonly CylindricalFeature[],
  centre: Vec3,
  d: Vec3,
  anchor: Boss | null,
  tol: number,
): HolePattern | null => {
  if (holes.length < MIN_PATTERN) return null
  const radii = holes.map((h) => radial(h.axis.origin, centre, d))
  const r = radii.reduce((s, x) => s + x, 0) / radii.length
  if (r <= tol || radii.some((x) => Math.abs(x - r) > tol)) return null
  const angle = (h: CylindricalFeature) => clockAngle(offAxis(h.axis.origin, centre, d), d)
  if (!evenlySpaced(holes.map(angle))) return null
  const ordered = holes.toSorted((a, b) => angle(a) - angle(b))
  const frame = clockFrame(d)
  const hours = ordered.map((h) => Math.round(angle(h) / 30) % 12 || 12)
  return {
    kind: "circle",
    holes: ordered,
    centre,
    direction: d,
    diameter: 2 * r,
    anchor,
    hours: frame !== null && new Set(hours).size === hours.length ? hours : null,
  }
}

const row = (holes: readonly CylindricalFeature[], tol: number): HolePattern | null => {
  if (holes.length < MIN_PATTERN) return null
  const spread = [0, 1, 2].map((i) => {
    const at = holes.map((h) => h.axis.origin[i] ?? 0)
    return Math.max(...at) - Math.min(...at)
  })
  const axis = spread.indexOf(Math.max(...spread))
  const ordered = holes.toSorted((a, b) => (a.axis.origin[axis] ?? 0) - (b.axis.origin[axis] ?? 0))
  const first = ordered[0]
  const last = ordered.at(-1)
  if (first === undefined || last === undefined) return null
  const line = normalise(sub(last.axis.origin, first.axis.origin))
  if (line === null) return null
  const step = vecLength(sub(last.axis.origin, first.axis.origin)) / (ordered.length - 1)
  const straight = ordered.every(
    (h, i) =>
      radial(h.axis.origin, first.axis.origin, line) <= tol &&
      Math.abs(dot(sub(h.axis.origin, first.axis.origin), line) - i * step) <=
        Math.max(tol, 0.02 * step),
  )
  return straight ? { kind: "row", holes: ordered } : null
}

const findPatterns = (
  holes: readonly CylindricalFeature[],
  bosses: readonly Boss[],
  tol: number,
): HolePattern[] => {
  const bores = new Set(bosses.flatMap((b) => b.bores.map((h) => h.name)))
  const free = holes.filter((h) => !bores.has(h.name))
  // Equal holes on parallel axes, as build123d groups by radius then filters by axis.
  const sets: CylindricalFeature[][] = []
  for (const h of free) {
    const set = sets.find(
      (s) =>
        s[0] !== undefined &&
        Math.abs(s[0].radius - h.radius) <= Math.max(1e-3 * h.radius, tol) &&
        parallel(s[0].axis.direction, h.axis.direction),
    )
    if (set === undefined) sets.push([h])
    else set.push(h)
  }
  const out: HolePattern[] = []
  for (const set of sets) {
    let left = [...set]
    // Round each boss: the holes at one distance from its axis.
    for (const boss of bosses) {
      if (!parallel(boss.direction, set[0]?.axis.direction ?? boss.direction)) continue
      const rings = new Map<number, CylindricalFeature[]>()
      for (const h of left) {
        const r = radial(h.axis.origin, boss.origin, boss.direction)
        const key = [...rings.keys()].find((k) => Math.abs(k - r) <= tol) ?? r
        rings.set(key, [...(rings.get(key) ?? []), h])
      }
      for (const ring of rings.values()) {
        const p = circle(ring, boss.origin, boss.direction, boss, tol)
        if (p === null) continue
        out.push(p)
        left = left.filter((h) => !ring.includes(h))
      }
    }
    if (left.length < MIN_PATTERN) continue
    const d = canonical(left[0]?.axis.direction ?? [0, 0, 1])
    const centre = scale(
      left.reduce<Vec3>((s, h) => add(s, h.axis.origin), [0, 0, 0]),
      1 / left.length,
    )
    const p = circle(left, centre, d, null, tol) ?? row(left, tol)
    if (p !== null) out.push(p)
  }
  const at = (p: HolePattern): Vec3 =>
    p.kind === "circle" ? p.centre : (p.holes[0]?.axis.origin ?? [0, 0, 0])
  return out.toSorted((a, b) => comparePoints(at(a), at(b)))
}

// ---------------------------------------------------------------------------------------------
// Pockets

/**
 * From a flat floor, the faces reachable without passing a flat face that faces the same way and
 * without dipping below the floor: build123d's rings of faces by topological distance, stopped
 * at the rim. It is a pocket when everything round those faces is rim above the floor (or holes
 * through it).
 */
const pocketFrom = (
  ctx: Context,
  floor: Extract<FaceInfo, { kind: "plane" }>,
  holeFaces: ReadonlySet<FaceId>,
): { floor: FaceId[]; faces: Set<FaceId> } | null => {
  const { byId, tol } = ctx
  const n = normalise(floor.normal) ?? floor.normal
  const level = dot(floor.centroid, n)
  const lowest = (f: FaceInfo) =>
    Math.min(
      ...[0, 1].flatMap((i) =>
        [0, 1].flatMap((j) =>
          [0, 1].map((k) =>
            dot(
              [
                (i ? f.bbox.max : f.bbox.min)[0],
                (j ? f.bbox.max : f.bbox.min)[1],
                (k ? f.bbox.max : f.bbox.min)[2],
              ],
              n,
            ),
          ),
        ),
      ),
    )
  const floors = [floor.id]
  const faces = new Set<FaceId>([floor.id])
  const queue: FaceId[] = [floor.id]
  let rim = false
  while (queue.length > 0) {
    const id = queue.shift()
    for (const nid of (id === undefined ? undefined : byId.get(id))?.adjacent ?? []) {
      if (faces.has(nid) || holeFaces.has(nid)) continue
      const f = byId.get(nid)
      if (f === undefined) return null
      if (f.kind === "plane" && dot(normalise(f.normal) ?? f.normal, n) >= PARALLEL_COS) {
        const at = dot(f.centroid, n)
        if (Math.abs(at - level) <= tol) {
          floors.push(f.id)
          faces.add(f.id)
          queue.push(f.id)
          continue
        }
        if (at > level + tol) {
          rim = true
          continue
        }
        return null
      }
      if (lowest(f) < level - tol) return null
      faces.add(f.id)
      queue.push(f.id)
    }
  }
  if (!rim || faces.size === floors.length) return null
  return surrounded(
    floor,
    n,
    [...faces].filter((id) => !floors.includes(id)),
    byId,
  )
    ? { floor: floors, faces }
    : null
}

/**
 * The walls close around the floor: seen along the floor's normal, they lie in every direction
 * from its centre, with no gap of half a turn. A channel open at both ends is not a pocket.
 */
const surrounded = (
  floor: FaceInfo,
  n: Vec3,
  walls: readonly FaceId[],
  byId: ReadonlyMap<FaceId, FaceInfo>,
): boolean => {
  const u = normalise(cross(n, Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  if (u === null) return false
  const v = cross(n, u)
  const angles = walls
    .flatMap((id) => {
      const f = byId.get(id)
      if (f === undefined) return []
      const d = offAxis(f.centroid, floor.centroid, n)
      return vecLength(d) > 0 ? [(Math.atan2(dot(d, v), dot(d, u)) * 180) / Math.PI] : []
    })
    .toSorted((a, b) => a - b)
  const gaps = angles.map((a, i) => ((angles[(i + 1) % angles.length] ?? a) - a + 360) % 360)
  return angles.length >= 3 && Math.max(...gaps) < 179
}

const findPockets = (ctx: Context, holeFaces: ReadonlySet<FaceId>): Pocket[] => {
  const seen = new Set<FaceId>()
  const out: Pocket[] = []
  for (const f of ctx.faces) {
    if (f.kind !== "plane" || seen.has(f.id)) continue
    const p = pocketFrom(ctx, f, holeFaces)
    if (p === null) continue
    for (const id of p.faces) seen.add(id)
    const floorFaces = p.floor.flatMap((id) => ctx.byId.get(id) ?? [])
    const area = floorFaces.reduce((s, x) => s + x.area, 0)
    out.push({
      floor: p.floor.toSorted(),
      faces: p.faces,
      centroid: scale(
        floorFaces.reduce<Vec3>((s, x) => add(s, scale(x.centroid, x.area)), [0, 0, 0]),
        1 / area,
      ),
    })
  }
  return out.toSorted((a, b) => comparePoints(a.centroid, b.centroid))
}

// ---------------------------------------------------------------------------------------------
// Chamfers

/** A cone or a sloped flat face no wider than a chamfer: width = area over length. */
const isChamfer = (f: FaceInfo, diagonal: number): boolean => {
  const sloped =
    f.kind === "cone" || (f.kind === "plane" && Math.max(...f.normal.map(Math.abs)) < AXIS_ALIGNED)
  if (!sloped) return false
  const [a = 0, b = 0] = extents(f).toSorted((x, y) => y - x)
  const length = (Math.PI * (a + b)) / 2
  return length > 0 && f.area / length <= CHAMFER_WIDTH * diagonal
}

/** Find bosses, hole patterns, pockets and chamfers. Deterministic for a given set of faces. */
export const recognise = (
  faces: readonly FaceInfo[],
  features: readonly Feature[],
  diagonal: number,
): Recognised => {
  const tol = Math.max(1e-3 * diagonal, 1e-6)
  const ctx: Context = { faces, byId: new Map(faces.map((f) => [f.id, f])), tol }
  const round = features.filter((f): f is CylindricalFeature => f.kind !== "planar")
  const holeFaces = new Set(round.flatMap((f) => f.faces))
  // Pockets first: the round wall a pocket keeps clear of a boss is the pocket's, not the boss's.
  const pockets = findPockets(ctx, holeFaces)
  const inPocket = new Set(pockets.flatMap((p) => [...p.faces]))
  const bosses = findBosses(
    { ...ctx, faces: faces.filter((f) => !inPocket.has(f.id)) },
    round,
  ).toSorted((a, b) => comparePoints(a.origin, b.origin))
  const holes = round.filter((f) => f.kind === "hole")
  // Boss faces stay in: the cone that breaks a boss's edge is a chamfer too.
  const taken = new Set([...holeFaces, ...pockets.flatMap((p) => [...p.faces])])
  return {
    bosses,
    patterns: findPatterns(holes, bosses, tol),
    pockets,
    chamfers: new Set(
      faces.filter((f) => !taken.has(f.id) && isChamfer(f, diagonal)).map((f) => f.id),
    ),
  }
}
