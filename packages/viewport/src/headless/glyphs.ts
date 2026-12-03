import { type Projection, project, type V3 } from "./camera"
import { circlePoints, fillConvex, type Point, type Rgb8, strokeLine } from "./image"
import type { PreparedMesh } from "./mesh"
import type { Target } from "./raster"

/**
 * A fixture or load drawn on its target CAD faces (ids as in `surface.faceIds`). The renderer
 * places the arrows on the parts of those faces the camera sees, so a glyph never floats in front
 * of geometry that hides its face.
 */
export type Glyph =
  /** Arrows pushing into the surface, with the SolidWorks fixed-geometry bar at the tail. */
  | { readonly kind: "fixture"; readonly faces: readonly number[] }
  /** Arrows along `dir` (the load direction) ending on the surface. */
  | { readonly kind: "load"; readonly faces: readonly number[]; readonly dir: V3 }

/** One arrow in world space: its tip touches the surface at `at`. */
export interface PlacedGlyph {
  readonly kind: Glyph["kind"]
  readonly at: V3
  readonly dir: V3
  /** Arrow length in model units: shorter on small faces such as a hole, so it stays on them. */
  readonly length: number
}

export interface GlyphPlacement {
  readonly placed: readonly PlacedGlyph[]
  /** Target faces with no visible part in this view, per glyph kind. */
  readonly hiddenFaces: { readonly fixture: number; readonly load: number }
}

const unitOf = (d: V3): V3 => {
  const l = Math.hypot(d[0], d[1], d[2]) || 1
  return [d[0] / l, d[1] / l, d[2] / l]
}

/** World-space glyph length for a model of this size. Fixtures are shorter than loads. */
export const glyphLength = (kind: Glyph["kind"], diagonal: number) =>
  diagonal * (kind === "load" ? 0.11 : 0.075)

/** The arrow tail in world space. */
export function glyphTail(g: PlacedGlyph): V3 {
  const d = unitOf(g.dir)
  const len = g.length
  return [g.at[0] - d[0] * len, g.at[1] - d[1] * len, g.at[2] - d[2] * len]
}

const outlineOf = (c: Rgb8): Rgb8 => [c[0] * 0.35, c[1] * 0.35, c[2] * 0.35]

/**
 * World points the arrows may reach, so the camera fit leaves room for them before placement:
 * each target face's vertices pushed one glyph length back along the arrow (both ways along the
 * face normal for fixtures, whose side is only known once the view is fixed).
 */
export function glyphReach(glyphs: readonly Glyph[], mesh: PreparedMesh, faceIds: Uint32Array) {
  const want = new Map<number, Glyph[]>()
  for (const g of glyphs) for (const f of g.faces) want.set(f, [...(want.get(f) ?? []), g])
  const out: V3[] = []
  for (let tri = 0; tri < mesh.triangleCount; tri++) {
    const gs = want.get(faceIds[tri] ?? -1)
    if (gs === undefined) continue
    const v = mesh.indices[tri * 3] ?? 0
    const p: V3 = [
      mesh.positions[v * 3] ?? 0,
      mesh.positions[v * 3 + 1] ?? 0,
      mesh.positions[v * 3 + 2] ?? 0,
    ]
    const n: V3 = [
      mesh.faceNormals[tri * 3] ?? 0,
      mesh.faceNormals[tri * 3 + 1] ?? 0,
      mesh.faceNormals[tri * 3 + 2] ?? 0,
    ]
    for (const g of gs) {
      const len = glyphLength(g.kind, mesh.diagonal)
      const dirs: V3[] = g.kind === "load" ? [unitOf(g.dir)] : [n, [-n[0], -n[1], -n[2]]]
      for (const d of dirs) out.push([p[0] - d[0] * len, p[1] - d[1] * len, p[2] - d[2] * len])
    }
  }
  return out
}

interface Candidate {
  readonly x: number
  readonly y: number
  readonly at: V3
  /** Unit normal turned toward the viewer. */
  readonly n: V3
  readonly area: number
  /** Far enough inside the face's visible outline for an arrow tip. */
  readonly interior: boolean
}

/** Most arrows one glyph gets per target face, and in total. */
const PER_FACE = 3
const PER_GLYPH = 8

/**
 * Place each glyph's arrows on the visible triangles of its target faces, spread out in screen
 * space (farthest-point sampling from the visible centre). Uses the depth buffer of the surface
 * pass, so it runs after `rasterSurface`.
 */
export function placeGlyphs(
  glyphs: readonly Glyph[],
  mesh: PreparedMesh,
  faceIds: Uint32Array,
  screen: Float32Array,
  target: Target,
  p: Projection,
): GlyphPlacement {
  const { width: W, height: H } = target.color
  const T = p.basis.toward
  /** Inset from a face's visible outline, in buffer pixels. */
  const m = Math.max(6, Math.round((W + H) / 250))
  const byFace = new Map<number, Candidate[]>()
  const wanted = new Set(glyphs.flatMap((g) => g.faces))
  for (let tri = 0; tri < mesh.triangleCount; tri++) {
    const face = faceIds[tri] ?? -1
    if (!wanted.has(face)) continue
    const ia = mesh.indices[tri * 3] ?? 0
    const ib = mesh.indices[tri * 3 + 1] ?? 0
    const ic = mesh.indices[tri * 3 + 2] ?? 0
    const sx = ((screen[ia * 3] ?? 0) + (screen[ib * 3] ?? 0) + (screen[ic * 3] ?? 0)) / 3
    const sy =
      ((screen[ia * 3 + 1] ?? 0) + (screen[ib * 3 + 1] ?? 0) + (screen[ic * 3 + 1] ?? 0)) / 3
    const xi = Math.round(sx)
    const yi = Math.round(sy)
    if (xi < 0 || yi < 0 || xi >= W || yi >= H) continue
    if (target.face[yi * W + xi] !== face) continue // another face is in front here
    let nx = mesh.faceNormals[tri * 3] ?? 0
    let ny = mesh.faceNormals[tri * 3 + 1] ?? 0
    let nz = mesh.faceNormals[tri * 3 + 2] ?? 0
    const facing = nx * T[0] + ny * T[1] + nz * T[2]
    if (Math.abs(facing) < 0.12) continue // edge-on: an arrow there reads as floating
    if (facing < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    const area = Math.abs(
      ((screen[ib * 3] ?? 0) - (screen[ia * 3] ?? 0)) *
        ((screen[ic * 3 + 1] ?? 0) - (screen[ia * 3 + 1] ?? 0)) -
        ((screen[ib * 3 + 1] ?? 0) - (screen[ia * 3 + 1] ?? 0)) *
          ((screen[ic * 3] ?? 0) - (screen[ia * 3] ?? 0)),
    )
    const at: V3 = [
      ((mesh.positions[ia * 3] ?? 0) +
        (mesh.positions[ib * 3] ?? 0) +
        (mesh.positions[ic * 3] ?? 0)) /
        3,
      ((mesh.positions[ia * 3 + 1] ?? 0) +
        (mesh.positions[ib * 3 + 1] ?? 0) +
        (mesh.positions[ic * 3 + 1] ?? 0)) /
        3,
      ((mesh.positions[ia * 3 + 2] ?? 0) +
        (mesh.positions[ib * 3 + 2] ?? 0) +
        (mesh.positions[ic * 3 + 2] ?? 0)) /
        3,
    ]
    // Away from the visible outline, so arrows land on the face rather than on its edge.
    const sameFace = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < W && y < H && target.face[y * W + x] === face
    const interior =
      sameFace(xi - m, yi) && sameFace(xi + m, yi) && sameFace(xi, yi - m) && sameFace(xi, yi + m)
    const list = byFace.get(face) ?? []
    list.push({ x: sx, y: sy, at, n: [nx, ny, nz], area, interior })
    byFace.set(face, list)
  }

  const placed: PlacedGlyph[] = []
  const hiddenFaces = { fixture: 0, load: 0 }
  for (const g of glyphs) {
    const all = g.faces.flatMap((f) => byFace.get(f) ?? [])
    const inner = all.filter((c) => c.interior)
    const pool = inner.length > 0 ? inner : all
    hiddenFaces[g.kind] += g.faces.filter((f) => (byFace.get(f)?.length ?? 0) === 0).length
    const total = pool.reduce((a, c) => a + c.area, 0)
    if (pool.length === 0 || !(total > 0)) continue
    const cx = pool.reduce((a, c) => a + c.x * c.area, 0) / total
    const cy = pool.reduce((a, c) => a + c.y * c.area, 0) / total
    const extent = Math.hypot(
      Math.max(...all.map((c) => c.x)) - Math.min(...all.map((c) => c.x)),
      Math.max(...all.map((c) => c.y)) - Math.min(...all.map((c) => c.y)),
    )
    const length = Math.min(glyphLength(g.kind, mesh.diagonal), (0.6 * extent) / p.scale)
    const spacing = glyphLength(g.kind, mesh.diagonal) * p.scale * 1.1
    const limit = Math.min(PER_GLYPH, PER_FACE * g.faces.length)
    const chosen: Candidate[] = []
    const first = pool.reduce((best, c) =>
      Math.hypot(c.x - cx, c.y - cy) < Math.hypot(best.x - cx, best.y - cy) ? c : best,
    )
    chosen.push(first)
    const gap = pool.map((c) => Math.hypot(c.x - first.x, c.y - first.y))
    while (chosen.length < limit) {
      let bi = -1
      for (let i = 0; i < pool.length; i++) if (bi < 0 || (gap[i] ?? 0) > (gap[bi] ?? 0)) bi = i
      const next = pool[bi]
      if (next === undefined || (gap[bi] ?? 0) < spacing) break
      chosen.push(next)
      pool.forEach((c, i) => {
        gap[i] = Math.min(gap[i] ?? 0, Math.hypot(c.x - next.x, c.y - next.y))
      })
    }
    for (const c of chosen) {
      const dir: V3 = g.kind === "load" ? g.dir : [-c.n[0], -c.n[1], -c.n[2]]
      placed.push({ kind: g.kind, at: c.at, dir, length })
    }
  }
  return { placed, hiddenFaces }
}

/** Draw placed arrows in the supersampled buffer, on top of the part (glyphs are annotations). */
export function drawGlyphs(
  target: Target,
  glyphs: readonly PlacedGlyph[],
  p: Projection,
  diagonal: number,
  colors: { fixture: Rgb8; load: Rgb8 },
  px: number,
) {
  const img = target.color
  // Far glyphs first so near ones overlap them.
  const sorted = glyphs.toSorted((a, b) => project(p, ...a.at)[2] - project(p, ...b.at)[2])
  for (const g of sorted) {
    const c = g.kind === "load" ? colors.load : colors.fixture
    const [tx, ty] = project(p, ...g.at)
    const tail = glyphTail(g)
    const [sx, sy] = project(p, ...tail)
    const len2d = Math.hypot(tx - sx, ty - sy)
    const full = g.length * p.scale
    if (len2d < full * 0.28) {
      // Arrow along the view axis: a ring with a dot (toward viewer) or a cross (away).
      const towardViewer = project(p, ...tail)[2] < project(p, ...g.at)[2]
      const r = Math.max(5 * px, full * 0.16)
      fillConvex(img, circlePoints(tx, ty, r + 1.5 * px, 24), outlineOf(c))
      fillConvex(img, circlePoints(tx, ty, r, 24), c)
      fillConvex(img, circlePoints(tx, ty, r * 0.62, 24), outlineOf(c))
      if (towardViewer) fillConvex(img, circlePoints(tx, ty, r * 0.28, 16), c)
      else {
        const k = r * 0.42
        strokeLine(img, [tx - k, ty - k], [tx + k, ty + k], 1.6 * px, c)
        strokeLine(img, [tx - k, ty + k], [tx + k, ty - k], 1.6 * px, c)
      }
      continue
    }
    const ux = (tx - sx) / len2d
    const uy = (ty - sy) / len2d
    const nx = -uy
    const ny = ux
    const shaftW = Math.max(1.6 * px, len2d * 0.055)
    const headLen = Math.min(len2d * 0.42, Math.max(9 * px, len2d * 0.34))
    const headW = Math.max(shaftW * 2.6, 6 * px)
    const bx = tx - ux * headLen
    const by = ty - uy * headLen
    const head: Point[] = [
      [tx, ty],
      [bx + nx * headW * 0.5, by + ny * headW * 0.5],
      [bx - nx * headW * 0.5, by - ny * headW * 0.5],
    ]
    const o = 1.2 * px
    const dark = outlineOf(c)
    // Outline pass, then fill.
    strokeLine(img, [sx - ux * o, sy - uy * o], [bx, by], shaftW + 2 * o, dark)
    fillConvex(
      img,
      [
        [tx + ux * o * 1.8, ty + uy * o * 1.8],
        [bx + nx * (headW * 0.5 + o) - ux * o, by + ny * (headW * 0.5 + o) - uy * o],
        [bx - nx * (headW * 0.5 + o) - ux * o, by - ny * (headW * 0.5 + o) - uy * o],
      ],
      dark,
    )
    if (g.kind === "fixture") {
      // SolidWorks-style fixed marker: a bar across the tail.
      const bw = headW * 0.62
      strokeLine(
        img,
        [sx + nx * (bw + o), sy + ny * (bw + o)],
        [sx - nx * (bw + o), sy - ny * (bw + o)],
        shaftW * 1.6 + 2 * o,
        dark,
      )
      strokeLine(img, [sx + nx * bw, sy + ny * bw], [sx - nx * bw, sy - ny * bw], shaftW * 1.6, c)
    }
    strokeLine(img, [sx, sy], [bx + ux * px, by + uy * px], shaftW, c)
    fillConvex(img, head, c)
  }
}
