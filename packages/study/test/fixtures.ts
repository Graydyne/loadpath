import {
  type Author,
  type FaceInfo,
  type GeometryIndex,
  type Interface,
  type Vec3,
  FaceIdSchema,
  BodyHandleSchema,
  BodyIdSchema,
  InterfaceIdSchema,
} from "@loadpath/contracts"

/*
 * Hand-written geometry indexes. The L-bracket: a base plate x 0..60, y 0..40, z 0..T and a
 * wall x 0..5, y 0..40, z 0..50, with two through holes ⌀6.6 in the base at (35, 12) and
 * (35, 28). Each hole is two half-cylinder faces, as OpenCASCADE splits periodic faces.
 */

export const human: Author = { kind: "human", name: "Maya" }
export const agent: Author = { kind: "agent", name: "Claude" }

const id = (s: string) => FaceIdSchema.make(s)

const round = (n: number) => Math.round(n * 100) / 100
const fingerprint = (kind: string, area: number, c: Vec3) =>
  `${kind}:${round(area)}:${c.map(round).join(",")}`

export const plane = (
  faceId: string,
  normal: Vec3,
  centroid: Vec3,
  area: number,
  min: Vec3,
  max: Vec3,
  adjacent: readonly string[] = [],
): FaceInfo => ({
  id: id(faceId),
  kind: "plane",
  area,
  centroid,
  normal,
  bbox: { min, max },
  adjacent: adjacent.map(id),
  fingerprint: fingerprint("plane", area, centroid),
})

/** Half of a vertical (Z-axis) cylinder; `side` +1 is the y ≥ cy half. */
export const halfCylinderZ = (
  faceId: string,
  centre: readonly [number, number],
  radius: number,
  z0: number,
  z1: number,
  side: 1 | -1,
  concave: boolean,
  adjacent: readonly string[] = [],
): FaceInfo => {
  const [cx, cy] = centre
  const height = z1 - z0
  const area = Math.PI * radius * height
  const centroid: Vec3 = [cx, cy + (side * 2 * radius) / Math.PI, (z0 + z1) / 2]
  return {
    id: id(faceId),
    kind: "cylinder",
    area,
    centroid,
    axis: { origin: [cx, cy, z0], direction: [0, 0, 1] },
    radius,
    concave,
    bbox: {
      min: [cx - radius, side > 0 ? cy : cy - radius, z0],
      max: [cx + radius, side > 0 ? cy + radius : cy, z1],
    },
    adjacent: adjacent.map(id),
    fingerprint: fingerprint("cylinder", area, centroid),
  }
}

const HOLE_R = 3.3
const holeArea = Math.PI * HOLE_R * HOLE_R

interface BracketOptions {
  /** Base plate thickness, mm. */
  readonly thickness?: number
  /** Hole centres in the base (x, y). */
  readonly holes?: readonly (readonly [number, number])[]
  /** Face id numbering offset, to mimic a re-import that renumbers faces. */
  readonly idOffset?: number
  readonly path?: string
}

export const bracket = (options: BracketOptions = {}): GeometryIndex => {
  const t = options.thickness ?? 5
  const holes = options.holes ?? [
    [35, 12],
    [35, 28],
  ]
  const off = options.idOffset ?? 0
  const f = (n: number) => `f${n + off}`
  const holeFaces = holes.flatMap(([x, y], i) => [
    halfCylinderZ(f(9 + 2 * i), [x, y], HOLE_R, 0, t, 1, true, [f(1), f(2), f(10 + 2 * i)]),
    halfCylinderZ(f(10 + 2 * i), [x, y], HOLE_R, 0, t, -1, true, [f(1), f(2), f(9 + 2 * i)]),
  ])
  const holeIds = holeFaces.map((h) => h.id)
  const wallH = 50
  const faces: FaceInfo[] = [
    plane(
      f(1),
      [0, 0, -1],
      [30, 20, 0],
      60 * 40 - holes.length * holeArea,
      [0, 0, 0],
      [60, 40, 0],
      [f(3), f(4), f(5), f(6), ...holeIds],
    ),
    plane(
      f(2),
      [0, 0, 1],
      [32.5, 20, t],
      55 * 40 - holes.length * holeArea,
      [5, 0, t],
      [60, 40, t],
      [f(3), f(4), f(5), f(7), ...holeIds],
    ),
    plane(
      f(3),
      [1, 0, 0],
      [60, 20, t / 2],
      40 * t,
      [60, 0, 0],
      [60, 40, t],
      [f(1), f(2), f(4), f(5)],
    ),
    plane(
      f(4),
      [0, -1, 0],
      [20, 0, 15],
      60 * t + 5 * (wallH - t),
      [0, 0, 0],
      [60, 0, wallH],
      [f(1), f(2), f(3), f(6), f(7), f(8)],
    ),
    plane(
      f(5),
      [0, 1, 0],
      [20, 40, 15],
      60 * t + 5 * (wallH - t),
      [0, 40, 0],
      [60, 40, wallH],
      [f(1), f(2), f(3), f(6), f(7), f(8)],
    ),
    plane(
      f(6),
      [-1, 0, 0],
      [0, 20, wallH / 2],
      40 * wallH,
      [0, 0, 0],
      [0, 40, wallH],
      [f(1), f(4), f(5), f(8)],
    ),
    plane(
      f(7),
      [1, 0, 0],
      [5, 20, (wallH + t) / 2],
      40 * (wallH - t),
      [5, 0, t],
      [5, 40, wallH],
      [f(2), f(4), f(5), f(8)],
    ),
    plane(
      f(8),
      [0, 0, 1],
      [2.5, 20, wallH],
      5 * 40,
      [0, 0, wallH],
      [5, 40, wallH],
      [f(4), f(5), f(6), f(7)],
    ),
    ...holeFaces,
  ]
  return {
    source: {
      kind: "step",
      path: options.path ?? "/work/bracket.step",
      sha256: `sha-${t}-${holes.length}`,
      units: "mm",
    },
    bodies: [
      {
        id: BodyIdSchema.make("b1"),
        handle: BodyHandleSchema.make("body1"),
        name: null,
        centroid: [0, 0, 0],
        volume: 60 * 40 * t + 5 * 40 * (wallH - t) - holes.length * holeArea * t,
        bbox: { min: [0, 0, 0], max: [60, 40, wallH] },
        faces: faces.map((x) => x.id),
      },
    ],
    faces,
    edges: [],
    interfaces: [],
  }
}

/** The bracket plus a separate 10 mm cube floating at x 100..110 (body b2, faces c1..c6). */
export const bracketWithLooseBlock = (): GeometryIndex => {
  const base = bracket()
  const cube: FaceInfo[] = [
    plane("c1", [0, 0, -1], [105, 5, 0], 100, [100, 0, 0], [110, 10, 0], ["c3", "c4", "c5", "c6"]),
    plane(
      "c2",
      [0, 0, 1],
      [105, 5, 10],
      100,
      [100, 0, 10],
      [110, 10, 10],
      ["c3", "c4", "c5", "c6"],
    ),
    plane("c3", [-1, 0, 0], [100, 5, 5], 100, [100, 0, 0], [100, 10, 10], ["c1", "c2", "c5", "c6"]),
    plane("c4", [1, 0, 0], [110, 5, 5], 100, [110, 0, 0], [110, 10, 10], ["c1", "c2", "c5", "c6"]),
    plane("c5", [0, -1, 0], [105, 0, 5], 100, [100, 0, 0], [110, 0, 10], ["c1", "c2", "c3", "c4"]),
    plane(
      "c6",
      [0, 1, 0],
      [105, 10, 5],
      100,
      [100, 10, 0],
      [110, 10, 10],
      ["c1", "c2", "c3", "c4"],
    ),
  ]
  return {
    ...base,
    bodies: [
      ...base.bodies,
      {
        id: BodyIdSchema.make("b2"),
        handle: BodyHandleSchema.make("body2"),
        name: null,
        centroid: [0, 0, 0],
        volume: 1000,
        bbox: { min: [100, 0, 0], max: [110, 10, 10] },
        faces: cube.map((c) => c.id),
      },
    ],
    faces: [...base.faces, ...cube],
  }
}

/**
 * A frame: a base x 0..100, y 0..40, z 0..5 whose top is split in two faces, and two walls on its
 * +X half, x 60..65 and x 90..95, up to z 50. Both walls are on the same side of the part, as the
 * rails of a CubeSat frame are.
 */
export const twoWallFrame = (): GeometryIndex => {
  const faces: FaceInfo[] = [
    plane("f1", [0, 0, -1], [50, 20, 0], 4000, [0, 0, 0], [100, 40, 0], ["f3", "f4", "f5", "f6"]),
    plane("f2", [0, 0, 1], [30, 20, 5], 2400, [0, 0, 5], [60, 40, 5], ["f3"]),
    plane("f9", [0, 0, 1], [77.5, 20, 5], 1000, [65, 0, 5], [90, 40, 5], ["f4", "f5"]),
    plane("f3", [-1, 0, 0], [60, 20, 27.5], 1800, [60, 0, 5], [60, 40, 50], ["f2", "f7"]),
    plane("f4", [1, 0, 0], [65, 20, 27.5], 1800, [65, 0, 5], [65, 40, 50], ["f9", "f7"]),
    plane("f5", [-1, 0, 0], [90, 20, 27.5], 1800, [90, 0, 5], [90, 40, 50], ["f9", "f8"]),
    plane("f6", [1, 0, 0], [95, 20, 25], 2000, [95, 0, 0], [95, 40, 50], ["f1", "f8"]),
    plane("f7", [0, 0, 1], [62.5, 20, 50], 200, [60, 0, 50], [65, 40, 50], ["f3", "f4"]),
    plane("f8", [0, 0, 1], [92.5, 20, 50], 200, [90, 0, 50], [95, 40, 50], ["f5", "f6"]),
  ]
  return {
    source: { kind: "step", path: "/work/frame.step", sha256: "sha-frame", units: "mm" },
    bodies: [
      {
        id: BodyIdSchema.make("b1"),
        handle: BodyHandleSchema.make("body1"),
        name: null,
        centroid: [0, 0, 0],
        volume: 100 * 40 * 5 + 2 * 5 * 40 * 45,
        bbox: { min: [0, 0, 0], max: [100, 40, 50] },
        faces: faces.map((x) => x.id),
      },
    ],
    faces,
    edges: [],
    interfaces: [],
  }
}

/** One block's five outer faces, `p` its face prefix, spanning x0..x1, y and z 0..10. */
const blockFaces = (p: string, x0: number, x1: number, outer: -1 | 1): FaceInfo[] => {
  const xm = (x0 + x1) / 2
  const w = x1 - x0
  const end = outer === -1 ? x0 : x1
  return [
    plane(`${p}1`, [outer, 0, 0], [end, 5, 5], 100, [end, 0, 0], [end, 10, 10]),
    plane(`${p}2`, [0, -1, 0], [xm, 0, 5], w * 10, [x0, 0, 0], [x1, 0, 10]),
    plane(`${p}3`, [0, 1, 0], [xm, 10, 5], w * 10, [x0, 10, 0], [x1, 10, 10]),
    plane(`${p}4`, [0, 0, -1], [xm, 5, 0], w * 10, [x0, 0, 0], [x1, 10, 0]),
    plane(`${p}5`, [0, 0, 1], [xm, 5, 10], w * 10, [x0, 0, 10], [x1, 10, 10]),
  ]
}

/**
 * How the two blocks of `twoBlocks` meet, as import would classify it. Their diagonal is 33 mm, so
 * Loadpath proposes joining bodies up to 0.066 mm apart and lists them up to 0.33 mm.
 */
export type Meeting =
  "touch" | "pin" | "overlap" | "press" | "gap" | "near" | "clearance" | "point" | "apart"

const AXIS_X = { origin: [0, 5, 5], direction: [1, 0, 0] } as const

/**
 * Two blocks, x 0..10 (body1, "Steel block") and x 10..30 (body2, unnamed). Touching, they share
 * the face s1 at x 10; otherwise each has its own end face there (a6, b6) and `meet` says how they
 * meet. `apart` has no interface at all.
 */
export const twoBlocks = (options: { readonly meet?: Meeting } = {}): GeometryIndex => {
  const meet = options.meet ?? "touch"
  const shares = meet === "touch" || meet === "pin"
  const a = blockFaces("a", 0, 10, -1)
  const b = blockFaces("b", 10, 30, 1)
  const ends = shares
    ? [plane("s1", [1, 0, 0], [10, 5, 5], 100, [10, 0, 0], [10, 10, 10])]
    : [
        plane("a6", [1, 0, 0], [10, 5, 5], 100, [10, 0, 0], [10, 10, 10]),
        plane("b6", [-1, 0, 0], [10, 5, 5], 100, [10, 0, 0], [10, 10, 10]),
      ]
  const [endA, endB = endA] = ends.map((f) => f.id)
  const b1 = BodyIdSchema.make("b1")
  const b2 = BodyIdSchema.make("b2")
  const common = {
    id: InterfaceIdSchema.make("i1"),
    bodies: [b1, b2] as const,
    faces: [[endA ?? id("s1")], [endB ?? id("s1")]] as const,
  }
  const interfaces: Interface[] = (() => {
    switch (meet) {
      case "touch":
        return [{ ...common, shape: "coincident", area: 100 }]
      case "pin":
        return [{ ...common, shape: "coincident", area: 100, axis: AXIS_X }]
      case "overlap":
        return [{ ...common, shape: "overlap", area: 0, volume: 12.5 }]
      case "press":
        return [{ ...common, shape: "overlap", area: 100, volume: 3, axis: AXIS_X, depth: 0.012 }]
      case "gap":
        return [{ ...common, shape: "parallelGap", area: 100, distance: 0.05 }]
      case "near":
        return [{ ...common, shape: "parallelGap", area: 100, distance: 0.2 }]
      case "clearance":
        return [{ ...common, shape: "coaxial", area: 100, axis: AXIS_X, radialGap: 0.03 }]
      case "point":
        return [{ ...common, shape: "point", area: 0, distance: 0 }]
      case "apart":
        return []
    }
  })()
  return {
    source: { kind: "step", path: "/work/blocks.step", sha256: "sha-blocks", units: "mm" },
    bodies: [
      {
        id: b2,
        handle: BodyHandleSchema.make("body2"),
        name: null,
        volume: 2000,
        bbox: { min: [10, 0, 0], max: [30, 10, 10] },
        centroid: [20, 5, 5],
        faces: [...b.map((f) => f.id), endB ?? id("s1")],
      },
      {
        id: b1,
        handle: BodyHandleSchema.make("body1"),
        name: "Steel block",
        volume: 1000,
        bbox: { min: [0, 0, 0], max: [10, 10, 10] },
        centroid: [5, 5, 5],
        faces: [...a.map((f) => f.id), endA ?? id("s1")],
      },
    ],
    faces: [...a, ...b, ...ends],
    edges: [],
    interfaces,
  }
}
