import {
  type BodyId,
  BodyHandleSchema,
  type EdgeId,
  type EdgeInfo,
  type FaceId,
  type FaceInfo,
  type GeometryIndex,
  GeometryIndexSchema,
  type Vec3,
} from "@loadpath/contracts"
import { Schema } from "effect"
import stepIndex from "./l-bracket.index.json"

const faceId = (s: string) => s as FaceId
const edgeId = (s: string) => s as EdgeId
const bodyId = (s: string) => s as BodyId

/** Display triangles of the part, faces referenced by index into `faceIds`. */
interface BracketTessellation {
  readonly faceIds: readonly FaceId[]
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly indices: Uint32Array
  /** Index into `faceIds` per triangle. */
  readonly triangleFace: Uint32Array
}

/** A hole's axis position on its wall and its diameter, mm. */
interface UprightHole {
  readonly x: number
  readonly z: number
  readonly d: number
}
interface BaseHole {
  readonly x: number
  readonly y: number
  readonly d: number
}

/**
 * The sample L-bracket of examples/l-bracket.step: an upright wall in the XZ plane (y from 0 to t)
 * with one hole through it, and a base plate in the XY plane (z from 0 to t) with two. Z is up.
 *
 * Every face is meshed as structured patches (O-grid tiles around holes) so the result
 * surface looks like a real FE mesh and face ids stay stable when parameters change.
 */
export interface BracketParams {
  /** Wall thickness of upright and base, mm. */
  readonly t: number
  /** Inside-corner fillet radius, mm (0 = sharp corner). */
  readonly r: number
  /** Width along X, mm. */
  readonly W: number
  /** Height of the upright along Z, mm. */
  readonly H: number
  /** Depth of the base along Y, mm. */
  readonly L: number
  readonly uprightHole: UprightHole
  /** In order of x, as the file numbers them. */
  readonly baseHoles: readonly [BaseHole, BaseHole]
}

/** The example file's own face data, as its import indexes it (test/demo-bracket.test.ts). */
export const STEP_INDEX: GeometryIndex = Schema.decodeUnknownSync(GeometryIndexSchema)(stepIndex)

/** The bracket's dimensions as the file has them: its box, wall thickness and holes. */
function paramsOf(index: GeometryIndex): BracketParams {
  const box = index.bodies[0]?.bbox
  const cylinders = index.faces.flatMap((f) => (f.kind === "cylinder" ? [f] : []))
  const upright = cylinders.find((c) => c.axis.direction[1] !== 0)
  const base = cylinders
    .filter((c) => c.axis.direction[2] !== 0)
    .toSorted((a, b) => a.axis.origin[0] - b.axis.origin[0])
  const top = index.faces.find(
    (f) => f.kind === "plane" && f.normal[2] === 1 && f.centroid[2] === box?.max[2],
  )
  const [b0, b1] = base
  if (
    box === undefined ||
    upright === undefined ||
    b0 === undefined ||
    b1 === undefined ||
    top === undefined
  )
    throw new Error("The example file is not the L-bracket the demo meshes.")
  const baseHole = (c: typeof b0): BaseHole => ({
    x: c.axis.origin[0],
    y: c.axis.origin[1],
    d: 2 * c.radius,
  })
  return {
    t: top.bbox.max[1] - top.bbox.min[1],
    r: 0,
    W: box.max[0],
    L: box.max[1],
    H: box.max[2],
    uprightHole: { x: upright.axis.origin[0], z: upright.axis.origin[2], d: 2 * upright.radius },
    baseHoles: [baseHole(b0), baseHole(b1)],
  }
}

export const DEFAULT_BRACKET: BracketParams = paramsOf(STEP_INDEX)

/** Whether these are the example file's dimensions, so its own face data describes the part. */
const isStepPart = (p: BracketParams) => JSON.stringify(p) === JSON.stringify(DEFAULT_BRACKET)

/** Face ids as the example file numbers them. f12 exists only when the corner is filleted. */
const FACE = {
  sideMinusX: faceId("f1"),
  uprightBack: faceId("f2"),
  baseBottom: faceId("f3"),
  baseEnd: faceId("f4"),
  baseTop: faceId("f5"),
  uprightFront: faceId("f6"),
  uprightTop: faceId("f7"),
  sidePlusX: faceId("f8"),
  uprightHole: faceId("f9"),
  baseHole1: faceId("f10"),
  baseHole2: faceId("f11"),
  fillet: faceId("f12"),
} as const

/** A hole of the bracket in world coordinates: its wall, its name, its mid-wall centre and axis. */
export interface BracketHole {
  readonly face: FaceId
  /** As the study names holes: hole1..n by position x, then y, then z. */
  readonly name: string
  readonly center: Vec3
  /** 1 for the upright's hole (along Y), 2 for the base's (along Z). */
  readonly axis: 1 | 2
  readonly d: number
}

export function bracketHoles(p: BracketParams): readonly BracketHole[] {
  const [h1, h2] = p.baseHoles
  const holes = [
    {
      face: FACE.uprightHole,
      center: [p.uprightHole.x, p.t / 2, p.uprightHole.z] as Vec3,
      axis: 1 as const,
      d: p.uprightHole.d,
    },
    { face: FACE.baseHole1, center: [h1.x, h1.y, p.t / 2] as Vec3, axis: 2 as const, d: h1.d },
    { face: FACE.baseHole2, center: [h2.x, h2.y, p.t / 2] as Vec3, axis: 2 as const, d: h2.d },
  ]
  return holes
    .toSorted(
      (a, b) => a.center[0] - b.center[0] || a.center[1] - b.center[1] || a.center[2] - b.center[2],
    )
    .map((h, i) => ({ ...h, name: `hole${i + 1}` }))
}

export interface BracketModel {
  readonly params: BracketParams
  readonly tessellation: BracketTessellation
  readonly index: GeometryIndex
  /** mm³ */
  readonly volume: number
  /** Plain-language name per face, for verdicts ("the base", "the inside corner"). */
  readonly describe: (f: FaceId) => string
}

type V3 = [number, number, number]
const add = (a: Vec3, b: Vec3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mul = (a: Vec3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const lerp = (a: Vec3, b: Vec3, s: number): V3 => add(a, mul(sub(b, a), s))

class MeshBuilder {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly idx: number[] = []
  readonly triFace: number[] = []
  face = 0

  constructor(readonly h: number) {}

  segs(len: number) {
    return Math.max(1, Math.round(len / this.h))
  }

  vert(p: Vec3, n: Vec3): number {
    this.pos.push(p[0], p[1], p[2])
    this.nor.push(n[0], n[1], n[2])
    return this.pos.length / 3 - 1
  }

  private p(i: number): V3 {
    return [this.pos[i * 3] ?? 0, this.pos[i * 3 + 1] ?? 0, this.pos[i * 3 + 2] ?? 0]
  }
  private n(i: number): V3 {
    return [this.nor[i * 3] ?? 0, this.nor[i * 3 + 1] ?? 0, this.nor[i * 3 + 2] ?? 0]
  }

  /** Adds a triangle, flipping it so its winding agrees with the vertex normals. */
  tri(a: number, b: number, c: number) {
    const pa = this.p(a)
    const g = cross(sub(this.p(b), pa), sub(this.p(c), pa))
    const area2 = Math.hypot(g[0], g[1], g[2])
    if (area2 < 1e-9) return
    const expected = add(add(this.n(a), this.n(b)), this.n(c))
    if (dot(g, expected) < 0) this.idx.push(a, c, b)
    else this.idx.push(a, b, c)
    this.triFace.push(this.face)
  }

  quad(a: number, b: number, c: number, d: number) {
    this.tri(a, b, c)
    this.tri(a, c, d)
  }
}

interface Frame {
  readonly origin: Vec3
  readonly u: Vec3
  readonly v: Vec3
  readonly n: Vec3
}
const onFrame = (f: Frame, a: number, b: number): V3 => add(f.origin, add(mul(f.u, a), mul(f.v, b)))

interface HoleTile {
  readonly cu: number
  readonly cv: number
  readonly a: number
  readonly R: number
}

/** Structured grid on a rectangle in a frame. */
function gridCell(m: MeshBuilder, f: Frame, u0: number, u1: number, v0: number, v1: number) {
  const nu = m.segs(u1 - u0)
  const nv = m.segs(v1 - v0)
  const ids: number[] = []
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++)
      ids.push(m.vert(onFrame(f, u0 + ((u1 - u0) * i) / nu, v0 + ((v1 - v0) * j) / nv), f.n))
  const at = (i: number, j: number) => ids[j * (nu + 1) + i] ?? 0
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) m.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
}

/** Perimeter angles of an O-grid tile; shared with the hole wall so the seams match. */
function tileAngles(
  m: MeshBuilder,
  tile: HoleTile,
): { angles: number[]; outer: [number, number][] } {
  const n = m.segs(2 * tile.a)
  const { a } = tile
  const outer: [number, number][] = []
  for (let k = 0; k < n; k++) outer.push([-a + (2 * a * k) / n, -a])
  for (let k = 0; k < n; k++) outer.push([a, -a + (2 * a * k) / n])
  for (let k = 0; k < n; k++) outer.push([a - (2 * a * k) / n, a])
  for (let k = 0; k < n; k++) outer.push([-a, a - (2 * a * k) / n])
  return { angles: outer.map(([x, y]) => Math.atan2(y, x)), outer }
}

/** Square tile with a circular hole, meshed as an O-grid (radial lines from circle to square). */
function holeCell(m: MeshBuilder, f: Frame, tile: HoleTile) {
  const { angles, outer } = tileAngles(m, tile)
  const layers = Math.max(2, m.segs(tile.a - tile.R))
  const K = angles.length
  const ids: number[] = []
  for (let k = 0; k < K; k++) {
    const th = angles[k] ?? 0
    const o = outer[k] ?? [0, 0]
    const inner: [number, number] = [tile.R * Math.cos(th), tile.R * Math.sin(th)]
    for (let j = 0; j <= layers; j++) {
      const s = j / layers
      ids.push(
        m.vert(
          onFrame(
            f,
            tile.cu + inner[0] + (o[0] - inner[0]) * s,
            tile.cv + inner[1] + (o[1] - inner[1]) * s,
          ),
          f.n,
        ),
      )
    }
  }
  const at = (k: number, j: number) => ids[(k % K) * (layers + 1) + j] ?? 0
  for (let k = 0; k < K; k++)
    for (let j = 0; j < layers; j++) m.quad(at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j + 1))
}

/** Planar face over a rectangle with hole tiles; the rest is cut into a grid of plain cells. */
function planarFace(
  m: MeshBuilder,
  f: Frame,
  u0: number,
  u1: number,
  v0: number,
  v1: number,
  holes: readonly HoleTile[],
) {
  const uc = new Set([u0, u1])
  const vc = new Set([v0, v1])
  for (const h of holes) {
    uc.add(h.cu - h.a)
    uc.add(h.cu + h.a)
    vc.add(h.cv - h.a)
    vc.add(h.cv + h.a)
  }
  const us = [...uc].filter((x) => x >= u0 - 1e-9 && x <= u1 + 1e-9).toSorted((a, b) => a - b)
  const vs = [...vc].filter((x) => x >= v0 - 1e-9 && x <= v1 + 1e-9).toSorted((a, b) => a - b)
  for (let i = 0; i < us.length - 1; i++)
    for (let j = 0; j < vs.length - 1; j++) {
      const a0 = us[i] ?? 0
      const a1 = us[i + 1] ?? 0
      const b0 = vs[j] ?? 0
      const b1 = vs[j + 1] ?? 0
      if (a1 - a0 < 1e-6 || b1 - b0 < 1e-6) continue
      const tile = holes.find(
        (h) => Math.abs(h.cu - h.a - a0) < 1e-6 && Math.abs(h.cv - h.a - b0) < 1e-6,
      )
      if (tile) holeCell(m, f, tile)
      else gridCell(m, f, a0, a1, b0, b1)
    }
}

/** Hole wall: concave cylinder through the thickness, seams matching the tile angles. */
function holeWall(
  m: MeshBuilder,
  center: Vec3,
  u: Vec3,
  v: Vec3,
  axis: Vec3,
  depth: number,
  R: number,
  angles: readonly number[],
) {
  const na = m.segs(depth)
  const K = angles.length
  const ids: number[] = []
  for (let k = 0; k < K; k++) {
    const th = angles[k] ?? 0
    const radial = add(mul(u, Math.cos(th)), mul(v, Math.sin(th)))
    const normal = mul(radial, -1)
    for (let j = 0; j <= na; j++)
      ids.push(m.vert(add(add(center, mul(radial, R)), mul(axis, (depth * j) / na)), normal))
  }
  const at = (k: number, j: number) => ids[(k % K) * (na + 1) + j] ?? 0
  for (let k = 0; k < K; k++)
    for (let j = 0; j < na; j++) m.quad(at(k, j), at(k + 1, j), at(k + 1, j + 1), at(k, j + 1))
}

/** Fillet region on a side face: a polar fan from the sharp corner to the arc. */
function fanPatch(m: MeshBuilder, f: Frame, t: number, r: number) {
  const nphi = Math.max(3, m.segs((Math.PI / 2) * r))
  const nr = m.segs(r)
  const corner = onFrame(f, t, t)
  const cid = m.vert(corner, f.n)
  const rings: number[][] = []
  for (let i = 0; i <= nphi; i++) {
    const phi = (1.5 - (0.5 * i) / nphi) * Math.PI // 270° → 180°
    const arc = onFrame(f, t + r + r * Math.cos(phi), t + r + r * Math.sin(phi))
    const col: number[] = [cid]
    for (let j = 1; j <= nr; j++) col.push(m.vert(lerp(corner, arc, j / nr), f.n))
    rings.push(col)
  }
  for (let i = 0; i < nphi; i++) {
    const a = rings[i] ?? []
    const b = rings[i + 1] ?? []
    m.tri(cid, a[1] ?? cid, b[1] ?? cid)
    for (let j = 1; j < nr; j++) m.quad(a[j] ?? 0, a[j + 1] ?? 0, b[j + 1] ?? 0, b[j] ?? 0)
  }
}

/** Concave fillet face: quarter cylinder along +Y. */
function filletFace(m: MeshBuilder, t: number, r: number, W: number) {
  const nphi = Math.max(3, m.segs((Math.PI / 2) * r))
  const ny = m.segs(W)
  const ids: number[] = []
  for (let i = 0; i <= nphi; i++) {
    const phi = (1.0 + (0.5 * i) / nphi) * Math.PI
    const c = Math.cos(phi)
    const s = Math.sin(phi)
    for (let j = 0; j <= ny; j++)
      ids.push(m.vert([t + r + r * c, (W * j) / ny, t + r + r * s], [-c, 0, -s]))
  }
  const at = (i: number, j: number) => ids[i * (ny + 1) + j] ?? 0
  for (let i = 0; i < nphi; i++)
    for (let j = 0; j < ny; j++) m.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
}

function circle(center: Vec3, u: Vec3, v: Vec3, R: number, segments = 72): number[] {
  const pts: number[] = []
  for (let i = 0; i <= segments; i++) {
    const th = (2 * Math.PI * i) / segments
    const p = add(center, add(mul(u, R * Math.cos(th)), mul(v, R * Math.sin(th))))
    pts.push(p[0], p[1], p[2])
  }
  return pts
}

/** A profile point (x, z) placed at depth y. */
const prof = (x: number, z: number, y: number) => [x, y, z]

/** One decimal, for face fingerprints. */
const round = (x: number) => Math.round(x * 10) / 10

/** The demo's part: the example file's face data when these are its dimensions, else the mesh's. */
export function buildBracket(params: BracketParams, h: number): BracketModel {
  const meshed = meshBracket(params, h)
  return isStepPart(params) ? { ...meshed, index: STEP_INDEX } : meshed
}

/** Local frame of the build: x along the base's depth (world Y), y across (world X), z up. */
const swapXY = (p: Vec3): V3 => [p[1], p[0], p[2]]

/** The bracket meshed procedurally, with face data measured from its own mesh. */
export function meshBracket(params: BracketParams, h: number): BracketModel {
  const { t, r, W, H, L } = params
  const m = new MeshBuilder(h)
  const faceIds: FaceId[] = []
  const begin = (id: FaceId) => {
    m.face = faceIds.length
    faceIds.push(id)
  }

  // Built in the local frame (the upright is the wall at x = 0..t, the base runs along +x), then
  // swapped into the file's frame below.
  const X: Vec3 = [1, 0, 0]
  const Y: Vec3 = [0, 1, 0]
  const Z: Vec3 = [0, 0, 1]
  const up = params.uprightHole
  const [b1, b2] = params.baseHoles
  // Each hole's O-grid tile stays inside its face, also when a fillet shortens the face.
  const uprightA = Math.min(up.d * 1.2, up.x, W - up.x, up.z - (t + r), H - up.z)
  const baseA = Math.min(
    ...[b1, b2].flatMap((b) => [b.d * 1.2, b.y - (t + r), L - b.y, b.x, W - b.x]),
    Math.abs(b2.x - b1.x) / 2,
  )
  const uprightTile: HoleTile = { cu: up.x, cv: up.z, a: uprightA, R: up.d / 2 }
  const baseTiles: HoleTile[] = [b1, b2].map((b) => ({ cu: b.y, cv: b.x, a: baseA, R: b.d / 2 }))

  begin(FACE.uprightBack)
  planarFace(m, { origin: [0, 0, 0], u: Y, v: Z, n: [-1, 0, 0] }, 0, W, 0, H, [uprightTile])
  begin(FACE.uprightFront)
  planarFace(m, { origin: [t, 0, 0], u: Y, v: Z, n: X }, 0, W, t + r, H, [uprightTile])
  begin(FACE.uprightTop)
  planarFace(m, { origin: [0, 0, H], u: X, v: Y, n: Z }, 0, t, 0, W, [])
  begin(FACE.baseTop)
  planarFace(m, { origin: [0, 0, t], u: X, v: Y, n: Z }, t + r, L, 0, W, baseTiles)
  begin(FACE.baseBottom)
  planarFace(m, { origin: [0, 0, 0], u: X, v: Y, n: [0, 0, -1] }, 0, L, 0, W, baseTiles)
  begin(FACE.baseEnd)
  planarFace(m, { origin: [L, 0, 0], u: Y, v: Z, n: X }, 0, W, 0, t, [])

  const sides = [
    [FACE.sideMinusX, 0, -1],
    [FACE.sidePlusX, W, 1],
  ] as const
  for (const [id, y, ny] of sides) {
    begin(id)
    const f: Frame = { origin: [0, y, 0], u: X, v: Z, n: [0, ny, 0] }
    gridCell(m, f, 0, t, 0, t)
    if (r > 0) {
      gridCell(m, f, t, t + r, 0, t)
      gridCell(m, f, 0, t, t, t + r)
      fanPatch(m, f, t, r)
    }
    gridCell(m, f, t + r, L, 0, t)
    gridCell(m, f, 0, t, t + r, H)
  }

  const uprightAngles = tileAngles(m, uprightTile).angles
  const baseAngles = tileAngles(m, baseTiles[0] ?? uprightTile).angles
  begin(FACE.uprightHole)
  holeWall(m, [0, up.x, up.z], Y, Z, X, t, up.d / 2, uprightAngles)
  for (const [id, b] of [
    [FACE.baseHole1, b1],
    [FACE.baseHole2, b2],
  ] as const) {
    begin(id)
    holeWall(m, [b.y, b.x, 0], X, Y, Z, t, b.d / 2, baseAngles)
  }
  if (r > 0) {
    begin(FACE.fillet)
    filletFace(m, t, r, W)
  }

  // Into the file's frame: swap x and y, which mirrors the part, so every triangle turns over.
  const positions = new Float32Array(m.pos.length)
  const normals = new Float32Array(m.nor.length)
  for (let i = 0; i < m.pos.length; i += 3) {
    positions.set(swapXY([m.pos[i] ?? 0, m.pos[i + 1] ?? 0, m.pos[i + 2] ?? 0]), i)
    normals.set(swapXY([m.nor[i] ?? 0, m.nor[i + 1] ?? 0, m.nor[i + 2] ?? 0]), i)
  }
  const indices = new Uint32Array(m.idx.length)
  for (let i = 0; i < m.idx.length; i += 3)
    indices.set([m.idx[i] ?? 0, m.idx[i + 2] ?? 0, m.idx[i + 1] ?? 0], i)
  const triangleFace = new Uint32Array(m.triFace)

  // Feature edges, in the local frame.
  type EdgeSpec = {
    id: string
    faces: FaceId[]
    pts: number[]
    dihedral: number
    sharpConcave: boolean
  }
  const edges: EdgeSpec[] = []
  const seg = (id: string, a: [number, number], b: [number, number], other: FaceId) => {
    for (const [side, y] of sides) {
      edges.push({
        id: `${id}${y === 0 ? "a" : "b"}`,
        faces: [side, other],
        pts: [...prof(a[0], a[1], y), ...prof(b[0], b[1], y)],
        dihedral: 90,
        sharpConcave: false,
      })
    }
  }
  seg("e-bottom", [0, 0], [L, 0], FACE.baseBottom)
  seg("e-end", [L, 0], [L, t], FACE.baseEnd)
  seg("e-basetop", [L, t], [t + r, t], FACE.baseTop)
  seg("e-front", [t, t + r], [t, H], FACE.uprightFront)
  seg("e-top", [t, H], [0, H], FACE.uprightTop)
  seg("e-back", [0, H], [0, 0], FACE.uprightBack)
  if (r > 0) {
    for (const [side, y] of sides) {
      const pts: number[] = []
      for (let i = 0; i <= 24; i++) {
        const phi = (1.5 - (0.5 * i) / 24) * Math.PI
        pts.push(t + r + r * Math.cos(phi), y, t + r + r * Math.sin(phi))
      }
      edges.push({
        id: `e-arc${y === 0 ? "a" : "b"}`,
        faces: [side, FACE.fillet],
        pts,
        dihedral: 90,
        sharpConcave: false,
      })
    }
  }
  const along = (
    id: string,
    x: number,
    z: number,
    faces: FaceId[],
    dihedral: number,
    sharpConcave: boolean,
  ) => edges.push({ id, faces, pts: [x, 0, z, x, W, z], dihedral, sharpConcave })
  along("e-heel", 0, 0, [FACE.uprightBack, FACE.baseBottom], 90, false)
  along("e-toe", L, 0, [FACE.baseBottom, FACE.baseEnd], 90, false)
  along("e-lip", L, t, [FACE.baseEnd, FACE.baseTop], 90, false)
  along("e-crest", t, H, [FACE.uprightFront, FACE.uprightTop], 90, false)
  along("e-crown", 0, H, [FACE.uprightTop, FACE.uprightBack], 90, false)
  if (r > 0) {
    along("e-fillet-base", t + r, t, [FACE.baseTop, FACE.fillet], 0, false)
    along("e-fillet-upright", t, t + r, [FACE.fillet, FACE.uprightFront], 0, false)
  } else {
    along("e-corner", t, t, [FACE.baseTop, FACE.uprightFront], 270, true)
  }
  /** A hole's rims on both faces it passes between, and the seam down its wall. */
  const holeEdges = (
    id: string,
    hole: FaceId,
    c0: Vec3,
    axis: Vec3,
    u: Vec3,
    v: Vec3,
    R: number,
    f0: FaceId,
    f1: FaceId,
  ) => {
    const c1 = add(c0, mul(axis, t))
    const rim = add(c0, mul(u, R))
    edges.push(
      {
        id: `${id}a`,
        faces: [f0, hole],
        pts: circle(c0, u, v, R),
        dihedral: 90,
        sharpConcave: false,
      },
      {
        id: `${id}b`,
        faces: [f1, hole],
        pts: circle(c1, u, v, R),
        dihedral: 90,
        sharpConcave: false,
      },
      {
        id: `${id}s`,
        faces: [hole],
        pts: [...rim, ...add(rim, mul(axis, t))],
        dihedral: 180,
        sharpConcave: false,
      },
    )
  }
  holeEdges(
    "e-hu",
    FACE.uprightHole,
    [0, up.x, up.z],
    X,
    Y,
    Z,
    up.d / 2,
    FACE.uprightBack,
    FACE.uprightFront,
  )
  holeEdges(
    "e-hb1",
    FACE.baseHole1,
    [b1.y, b1.x, 0],
    Z,
    X,
    Y,
    b1.d / 2,
    FACE.baseBottom,
    FACE.baseTop,
  )
  holeEdges(
    "e-hb2",
    FACE.baseHole2,
    [b2.y, b2.x, 0],
    Z,
    X,
    Y,
    b2.d / 2,
    FACE.baseBottom,
    FACE.baseTop,
  )
  for (const e of edges)
    for (let i = 0; i < e.pts.length; i += 3) {
      const [a, b] = [e.pts[i] ?? 0, e.pts[i + 1] ?? 0]
      e.pts[i] = b
      e.pts[i + 1] = a
    }

  // Face info from the tessellation, in the file's frame.
  const adjacency = new Map<FaceId, Set<FaceId>>()
  for (const e of edges) {
    const [a, b] = e.faces
    if (!a || !b) continue
    if (!adjacency.has(a)) adjacency.set(a, new Set())
    if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a)?.add(b)
    adjacency.get(b)?.add(a)
  }
  const holes = new Map(bracketHoles(params).map((hole) => [hole.face, hole]))
  const faces: FaceInfo[] = faceIds.map((id, fi) => {
    let area = 0
    const c: V3 = [0, 0, 0]
    const min: V3 = [Infinity, Infinity, Infinity]
    const max: V3 = [-Infinity, -Infinity, -Infinity]
    let nrm: V3 = [0, 0, 0]
    for (let tIdx = 0; tIdx < triangleFace.length; tIdx++) {
      if (triangleFace[tIdx] !== fi) continue
      const ids = [indices[tIdx * 3] ?? 0, indices[tIdx * 3 + 1] ?? 0, indices[tIdx * 3 + 2] ?? 0]
      const p = ids.map(
        (k) => [positions[k * 3] ?? 0, positions[k * 3 + 1] ?? 0, positions[k * 3 + 2] ?? 0] as V3,
      )
      const [p0, p1, p2] = p as [V3, V3, V3]
      const g = cross(sub(p1, p0), sub(p2, p0))
      const a = Math.hypot(g[0], g[1], g[2]) / 2
      area += a
      const cent = mul(add(add(p0, p1), p2), 1 / 3)
      c[0] += cent[0] * a
      c[1] += cent[1] * a
      c[2] += cent[2] * a
      nrm = add(nrm, g)
      for (const q of p)
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k] ?? 0, q[k] ?? 0)
          max[k] = Math.max(max[k] ?? 0, q[k] ?? 0)
        }
    }
    const centroid: V3 = area > 0 ? [c[0] / area, c[1] / area, c[2] / area] : [0, 0, 0]
    const nl = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1
    const base = {
      id,
      area,
      centroid,
      bbox: { min, max },
      adjacent: [...(adjacency.get(id) ?? [])],
    }
    const hole = holes.get(id)
    if (hole !== undefined) {
      const direction: Vec3 = hole.axis === 1 ? [0, 1, 0] : [0, 0, 1]
      return {
        ...base,
        kind: "cylinder",
        axis: { origin: hole.center, direction },
        radius: hole.d / 2,
        concave: true,
        fingerprint: `cylinder:${round(area)}:${round(hole.d / 2)}:${centroid.map(round).join(",")}`,
      }
    }
    if (id === FACE.fillet) {
      return {
        ...base,
        kind: "cylinder",
        axis: { origin: [0, t + r, t + r], direction: [1, 0, 0] },
        radius: r,
        concave: true,
        fingerprint: `cylinder:${round(area)}:${round(r)}:${centroid.map(round).join(",")}`,
      }
    }
    // + 0 turns a rounded -0 into 0.
    const normal = [nrm[0] / nl, nrm[1] / nl, nrm[2] / nl].map(
      (x) => Math.round(x * 1e6) / 1e6 + 0,
    ) as unknown as Vec3
    return {
      ...base,
      kind: "plane",
      normal,
      fingerprint: `plane:${round(area)}:${normal.map(round).join(",")}:${centroid.map(round).join(",")}`,
    }
  })

  const edgeInfos: EdgeInfo[] = edges.map((e) => {
    let len = 0
    for (let i = 3; i < e.pts.length; i += 3)
      len += Math.hypot(
        (e.pts[i] ?? 0) - (e.pts[i - 3] ?? 0),
        (e.pts[i + 1] ?? 0) - (e.pts[i - 2] ?? 0),
        (e.pts[i + 2] ?? 0) - (e.pts[i - 1] ?? 0),
      )
    return {
      id: edgeId(e.id),
      faces: e.faces,
      length: len,
      dihedralDeg: e.dihedral,
      sharpConcave: e.sharpConcave,
    }
  })

  const holeVol = (D: number) => Math.PI * (D / 2) ** 2 * t
  const filletVol = r > 0 ? r * r * (1 - Math.PI / 4) * W : 0
  const volume =
    (L * t + (H - t) * t) * W - holeVol(up.d) - holeVol(b1.d) - holeVol(b2.d) + filletVol

  const words: Record<string, string> = {
    [FACE.sideMinusX]: "the −X side",
    [FACE.sidePlusX]: "the +X side",
    [FACE.uprightBack]: "the back of the upright",
    [FACE.uprightFront]: "the front of the upright",
    [FACE.uprightTop]: "the top of the upright",
    [FACE.baseTop]: "the top of the base",
    [FACE.baseBottom]: "the underside of the base",
    [FACE.baseEnd]: "the end of the base",
    [FACE.fillet]: "the inside fillet",
    ...Object.fromEntries([...holes.values()].map((hole) => [hole.face, hole.name])),
  }

  return {
    params,
    volume,
    describe: (f) => words[f] ?? f,
    tessellation: {
      faceIds,
      positions,
      normals,
      indices,
      triangleFace,
    },
    index: {
      source: { kind: "step", path: "l-bracket.step", sha256: `mock-${t}-${r}`, units: "mm" },
      bodies: [
        {
          id: bodyId("b1"),
          handle: BodyHandleSchema.make("body1"),
          name: null,
          volume,
          bbox: { min: [0, 0, 0], max: [W, L, H] },
          centroid: [W / 2, L / 2, H / 2],
          faces: faceIds,
        },
      ],
      faces,
      edges: edgeInfos,
      interfaces: [],
    },
  }
}
