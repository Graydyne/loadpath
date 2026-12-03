import type {
  BodyId,
  EdgeId,
  EdgeInfo,
  FaceId,
  FaceInfo,
  GeometryIndex,
  Vec3,
} from "@loadpath/contracts"

const faceId = (s: string) => s as FaceId
const edgeId = (s: string) => s as EdgeId
const bodyId = (s: string) => s as BodyId

/** Display triangles of the part, faces referenced by index into `faceIds`. */
export interface BracketTessellation {
  readonly faceIds: readonly FaceId[]
  readonly positions: Float32Array
  readonly normals: Float32Array
  readonly indices: Uint32Array
  /** Index into `faceIds` per triangle. */
  readonly triangleFace: Uint32Array
}

/**
 * Procedural L-bracket: a vertical flange (bolted to a wall through two mount holes) and a
 * horizontal tab with a load hole. Z is up, the flange's outer face is x = 0.
 *
 * Every face is meshed as structured patches (O-grid tiles around holes) so the result
 * surface looks like a real FE mesh and face ids stay stable when parameters change.
 */
export interface BracketParams {
  /** Wall thickness of flange and tab, mm. */
  readonly t: number
  /** Inside-corner fillet radius, mm (0 = sharp corner). */
  readonly r: number
  readonly W: number
  readonly H: number
  readonly L: number
  readonly mountD: number
  readonly mountZ: number
  readonly mountY: readonly [number, number]
  readonly loadD: number
  readonly loadX: number
  readonly loadY: number
}

export const DEFAULT_BRACKET: BracketParams = {
  t: 4,
  r: 0,
  W: 50,
  H: 60,
  L: 70,
  mountD: 8,
  mountZ: 34,
  mountY: [13, 37],
  loadD: 10,
  loadX: 55,
  loadY: 25,
}

/** Stable face ids. f12 exists only when the corner is filleted. */
export const FACE = {
  flangeOuter: faceId("f1"),
  flangeInner: faceId("f2"),
  flangeTop: faceId("f3"),
  tabTop: faceId("f4"),
  tabBottom: faceId("f5"),
  tabEnd: faceId("f6"),
  sideMinusY: faceId("f7"),
  sidePlusY: faceId("f8"),
  mount1: faceId("f9"),
  mount2: faceId("f10"),
  loadHole: faceId("f11"),
  fillet: faceId("f12"),
} as const

export interface BracketModel {
  readonly params: BracketParams
  readonly tessellation: BracketTessellation
  readonly index: GeometryIndex
  /** mm³ */
  readonly volume: number
  /** Plain-language name per face, for verdicts ("the tab", "the inside corner"). */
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

export function buildBracket(params: BracketParams, h: number): BracketModel {
  const { t, r, W, H, L } = params
  const m = new MeshBuilder(h)
  const faceIds: FaceId[] = []
  const begin = (id: FaceId) => {
    m.face = faceIds.length
    faceIds.push(id)
  }

  const X: Vec3 = [1, 0, 0]
  const Y: Vec3 = [0, 1, 0]
  const Z: Vec3 = [0, 0, 1]
  const mountA = params.mountD * 1.2
  const loadA = params.loadD * 1.2
  const mountTiles: HoleTile[] = params.mountY.map((y) => ({
    cu: y,
    cv: params.mountZ,
    a: mountA,
    R: params.mountD / 2,
  }))
  const loadTile: HoleTile = { cu: params.loadX, cv: params.loadY, a: loadA, R: params.loadD / 2 }

  begin(FACE.flangeOuter)
  planarFace(m, { origin: [0, 0, 0], u: Y, v: Z, n: [-1, 0, 0] }, 0, W, 0, H, mountTiles)
  begin(FACE.flangeInner)
  planarFace(m, { origin: [t, 0, 0], u: Y, v: Z, n: X }, 0, W, t + r, H, mountTiles)
  begin(FACE.flangeTop)
  planarFace(m, { origin: [0, 0, H], u: X, v: Y, n: Z }, 0, t, 0, W, [])
  begin(FACE.tabTop)
  planarFace(m, { origin: [0, 0, t], u: X, v: Y, n: Z }, t + r, L, 0, W, [loadTile])
  begin(FACE.tabBottom)
  planarFace(m, { origin: [0, 0, 0], u: X, v: Y, n: [0, 0, -1] }, 0, L, 0, W, [loadTile])
  begin(FACE.tabEnd)
  planarFace(m, { origin: [L, 0, 0], u: Y, v: Z, n: X }, 0, W, 0, t, [])

  for (const [id, y, ny] of [
    [FACE.sideMinusY, 0, -1],
    [FACE.sidePlusY, W, 1],
  ] as const) {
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

  const mountAngles = tileAngles(m, mountTiles[0] ?? loadTile).angles
  const loadAngles = tileAngles(m, loadTile).angles
  begin(FACE.mount1)
  holeWall(m, [0, params.mountY[0], params.mountZ], Y, Z, X, t, params.mountD / 2, mountAngles)
  begin(FACE.mount2)
  holeWall(m, [0, params.mountY[1], params.mountZ], Y, Z, X, t, params.mountD / 2, mountAngles)
  begin(FACE.loadHole)
  holeWall(m, [params.loadX, params.loadY, 0], X, Y, Z, t, params.loadD / 2, loadAngles)
  if (r > 0) {
    begin(FACE.fillet)
    filletFace(m, t, r, W)
  }

  const positions = new Float32Array(m.pos)
  const normals = new Float32Array(m.nor)
  const indices = new Uint32Array(m.idx)
  const triangleFace = new Uint32Array(m.triFace)

  // Feature edges.
  type EdgeSpec = {
    id: string
    faces: FaceId[]
    pts: number[]
    dihedral: number
    sharpConcave: boolean
    draw: boolean
  }
  const edges: EdgeSpec[] = []
  const seg = (id: string, a: [number, number], b: [number, number], other: FaceId) => {
    for (const [side, y] of [
      [FACE.sideMinusY, 0],
      [FACE.sidePlusY, W],
    ] as const) {
      edges.push({
        id: `${id}${y === 0 ? "a" : "b"}`,
        faces: [side, other],
        pts: [...prof(a[0], a[1], y), ...prof(b[0], b[1], y)],
        dihedral: 90,
        sharpConcave: false,
        draw: true,
      })
    }
  }
  seg("e-bottom", [0, 0], [L, 0], FACE.tabBottom)
  seg("e-end", [L, 0], [L, t], FACE.tabEnd)
  seg("e-tabtop", [L, t], [t + r, t], FACE.tabTop)
  seg("e-inner", [t, t + r], [t, H], FACE.flangeInner)
  seg("e-top", [t, H], [0, H], FACE.flangeTop)
  seg("e-back", [0, H], [0, 0], FACE.flangeOuter)
  if (r > 0) {
    for (const [side, y] of [
      [FACE.sideMinusY, 0],
      [FACE.sidePlusY, W],
    ] as const) {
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
        draw: true,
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
    draw = true,
  ) => edges.push({ id, faces, pts: [x, 0, z, x, W, z], dihedral, sharpConcave, draw })
  along("e-heel", 0, 0, [FACE.flangeOuter, FACE.tabBottom], 90, false)
  along("e-toe", L, 0, [FACE.tabBottom, FACE.tabEnd], 90, false)
  along("e-lip", L, t, [FACE.tabEnd, FACE.tabTop], 90, false)
  along("e-crest", t, H, [FACE.flangeInner, FACE.flangeTop], 90, false)
  along("e-crown", 0, H, [FACE.flangeTop, FACE.flangeOuter], 90, false)
  if (r > 0) {
    along("e-fillet-tab", t + r, t, [FACE.tabTop, FACE.fillet], 0, false, false)
    along("e-fillet-flange", t, t + r, [FACE.fillet, FACE.flangeInner], 0, false, false)
  } else {
    along("e-corner", t, t, [FACE.tabTop, FACE.flangeInner], 90, true)
  }
  const holeEdges = (
    id: string,
    hole: FaceId,
    c0: Vec3,
    c1: Vec3,
    u: Vec3,
    v: Vec3,
    R: number,
    f0: FaceId,
    f1: FaceId,
  ) => {
    edges.push({
      id: `${id}a`,
      faces: [f0, hole],
      pts: circle(c0, u, v, R),
      dihedral: 90,
      sharpConcave: false,
      draw: true,
    })
    edges.push({
      id: `${id}b`,
      faces: [f1, hole],
      pts: circle(c1, u, v, R),
      dihedral: 90,
      sharpConcave: false,
      draw: true,
    })
  }
  for (const [i, hole] of [FACE.mount1, FACE.mount2].entries()) {
    const y = params.mountY[i as 0 | 1]
    holeEdges(
      `e-h${i + 1}`,
      hole,
      [0, y, params.mountZ],
      [t, y, params.mountZ],
      Y,
      Z,
      params.mountD / 2,
      FACE.flangeOuter,
      FACE.flangeInner,
    )
  }
  holeEdges(
    "e-h3",
    FACE.loadHole,
    [params.loadX, params.loadY, 0],
    [params.loadX, params.loadY, t],
    X,
    Y,
    params.loadD / 2,
    FACE.tabBottom,
    FACE.tabTop,
  )

  // Face info from the tessellation.
  const adjacency = new Map<FaceId, Set<FaceId>>()
  for (const e of edges) {
    const [a, b] = e.faces
    if (!a || !b) continue
    if (!adjacency.has(a)) adjacency.set(a, new Set())
    if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a)?.add(b)
    adjacency.get(b)?.add(a)
  }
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
    const isHole = id === FACE.mount1 || id === FACE.mount2 || id === FACE.loadHole
    const isFillet = id === FACE.fillet
    const nl = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1
    const base = {
      id,
      area,
      centroid,
      bbox: { min, max },
      adjacent: [...(adjacency.get(id) ?? [])],
    }
    if (isHole) {
      const R = id === FACE.loadHole ? params.loadD / 2 : params.mountD / 2
      const direction: Vec3 = id === FACE.loadHole ? Z : X
      const origin: Vec3 =
        id === FACE.loadHole
          ? [params.loadX, params.loadY, 0]
          : [0, id === FACE.mount1 ? params.mountY[0] : params.mountY[1], params.mountZ]
      return {
        ...base,
        kind: "cylinder",
        axis: { origin, direction },
        radius: R,
        concave: true,
        fingerprint: `cylinder:${round(area)}:${round(R)}:${centroid.map(round).join(",")}`,
      }
    }
    if (isFillet) {
      return {
        ...base,
        kind: "cylinder",
        axis: { origin: [t + r, 0, t + r], direction: Y },
        radius: r,
        concave: true,
        fingerprint: `cylinder:${round(area)}:${round(r)}:${centroid.map(round).join(",")}`,
      }
    }
    const normal: Vec3 = [nrm[0] / nl, nrm[1] / nl, nrm[2] / nl].map(
      (x) => Math.round(x * 1e6) / 1e6,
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
    (L * t + (H - t) * t) * W - 2 * holeVol(params.mountD) - holeVol(params.loadD) + filletVol

  const words: Record<string, string> = {
    [FACE.flangeOuter]: "the back of the flange",
    [FACE.flangeInner]: "the front of the flange",
    [FACE.flangeTop]: "the top of the flange",
    [FACE.tabTop]: "the top of the tab",
    [FACE.tabBottom]: "the underside of the tab",
    [FACE.tabEnd]: "the end of the tab",
    [FACE.sideMinusY]: "the −Y side",
    [FACE.sidePlusY]: "the +Y side",
    [FACE.mount1]: "hole1",
    [FACE.mount2]: "hole2",
    [FACE.loadHole]: "hole3",
    [FACE.fillet]: "the inside fillet",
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
        { id: bodyId("body1"), volume, bbox: { min: [0, 0, 0], max: [L, W, H] }, faces: faceIds },
      ],
      faces,
      edges: edgeInfos,
    },
  }
}
