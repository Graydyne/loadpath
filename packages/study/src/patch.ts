import {
  type FaceInfo,
  type LoadpathError,
  type Patch,
  type PatchFrame,
  type PatchShape,
  type Vec3,
  commandText,
  dot,
  formatQuantity,
  insidePatch,
  loadpathError,
  patchFrame,
  patchOutline,
  patchShape,
  sub,
} from "@loadpath/contracts"
import type { LoadedGeometry } from "./features"
import type { Target } from "./model"
import { faceName } from "./places"

/*
 * Whether a patch fits on its face: its centre and outline must lie on the face, inside the
 * triangles it is drawn with (so a patch over an edge or over a hole in the face is refused).
 * The same test answers support.add, load.add and study.check, so they cannot disagree.
 */

/** A patch placed on its host face: the face, its in-plane frame and the patch's outline. */
export interface PlacedPatch {
  readonly host: FaceInfo
  readonly frame: PatchFrame
  readonly center: Vec3
  readonly shape: PatchShape
}

/** 2D point-in-triangle with a tolerance, in the face's (u, v) coordinates. */
const inTriangle = (
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  tolerance: number,
): boolean => {
  const edge = (o: readonly [number, number], e: readonly [number, number]) => {
    const ex = e[0] - o[0]
    const ey = e[1] - o[1]
    const length = Math.hypot(ex, ey)
    return length === 0 ? 0 : (ex * (p[1] - o[1]) - ey * (p[0] - o[0])) / length
  }
  const d1 = edge(a, b)
  const d2 = edge(b, c)
  const d3 = edge(c, a)
  return (
    (d1 >= -tolerance && d2 >= -tolerance && d3 >= -tolerance) ||
    (d1 <= tolerance && d2 <= tolerance && d3 <= tolerance)
  )
}

type Uv = readonly [number, number]

/** The face's drawn triangles in its (u, v) frame about `origin`; empty when none are known. */
const trianglesUv = (
  geometry: LoadedGeometry,
  placed: PlacedPatch,
): readonly (readonly [Uv, Uv, Uv])[] => {
  const corners = geometry.drawn.get(placed.host.id)
  if (corners === undefined) return []
  const uv = (o: number): Uv => {
    const d = sub([corners[o] ?? 0, corners[o + 1] ?? 0, corners[o + 2] ?? 0], placed.center)
    return [dot(d, placed.frame.u), dot(d, placed.frame.v)]
  }
  const out: (readonly [Uv, Uv, Uv])[] = []
  for (let o = 0; o + 8 < corners.length; o += 9) out.push([uv(o), uv(o + 3), uv(o + 6)])
  return out
}

/** The distance from the origin to the nearest boundary edge of the triangles (edges used once). */
const roomAround = (triangles: readonly (readonly [Uv, Uv, Uv])[], grid: number): number => {
  const key = (p: Uv) => `${Math.round(p[0] / grid)},${Math.round(p[1] / grid)}`
  const edges = new Map<string, { a: Uv; b: Uv; n: number }>()
  for (const t of triangles)
    for (const [a, b] of [
      [t[0], t[1]],
      [t[1], t[2]],
      [t[2], t[0]],
    ] as const) {
      const k = [key(a), key(b)].toSorted().join("|")
      const e = edges.get(k)
      edges.set(k, { a, b, n: (e?.n ?? 0) + 1 })
    }
  let nearest = Number.POSITIVE_INFINITY
  for (const { a, b, n } of edges.values()) {
    if (n !== 1) continue
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const length2 = ex * ex + ey * ey
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, -(a[0] * ex + a[1] * ey) / length2))
    nearest = Math.min(nearest, Math.hypot(a[0] + t * ex, a[1] + t * ey))
  }
  return nearest
}

const patchWords = (shape: PatchShape): string =>
  shape.kind === "disc"
    ? `The ${formatQuantity(shape.radius, "length")} radius patch`
    : `The ${formatQuantity(shape.width, "length")} by ${formatQuantity(shape.height, "length")} patch`

/** Place `patch` on `host`; null when the host has no plane normal (not a flat face). */
export const placePatch = (patch: Patch, host: FaceInfo): PlacedPatch | null => {
  if (host.kind !== "plane" || host.normal === undefined) return null
  const frame = patchFrame(host.normal)
  return frame === null ? null : { host, frame, center: patch.center, shape: patchShape(patch) }
}

/** The refusal of a patch that is not on one flat face, in place words. */
export const patchNeedsFlatFace = (patch: Patch, what: string): LoadpathError =>
  loadpathError(
    "PatchNeedsFlatFace",
    `A patch goes on one flat face, and ${what} is not one.`,
    `Put "on" on a single flat face, such as "face.top"; ${commandText({ cmd: "geometry.query", query: { kind: "plane" } })} lists them. Without a patch, target the whole face.`,
    { on: patch.on.name },
  )

/**
 * Null when the patch lies on its face; else PatchOffFace, saying where it runs off in words and
 * the largest radius that fits about the same centre when it is a disc whose centre is on the face.
 */
export const patchFit = (placed: PlacedPatch, geometry: LoadedGeometry): LoadpathError | null => {
  const tolerance = 1e-4 * geometry.diagonal
  const where = faceName(geometry.places, placed.host.id)
  const offPlane = Math.abs(dot(sub(placed.center, placed.host.centroid), placed.frame.normal))
  const label = patchWords(placed.shape)
  if (offPlane > Math.max(tolerance, 1e-6)) {
    return loadpathError(
      "PatchOffFace",
      `${label}'s centre is ${formatQuantity(offPlane, "length")} off ${where}, so it is not on that face.`,
      "Give a centre that lies on the face: pick a point on it, or take its centroid from geometry.query.",
      { offPlane },
    )
  }
  const triangles = trianglesUv(geometry, placed)
  const onFace = (p: Vec3): boolean => {
    const d = sub(p, placed.center)
    const q: Uv = [dot(d, placed.frame.u), dot(d, placed.frame.v)]
    if (triangles.length === 0) {
      const { min, max } = placed.host.bbox
      return p.every((x, k) => x >= (min[k] ?? 0) - tolerance && x <= (max[k] ?? 0) + tolerance)
    }
    return triangles.some(([a, b, c]) => inTriangle(q, a, b, c, tolerance))
  }
  const outline = patchOutline(placed.center, placed.shape, placed.frame, 64)
  const centreOn = onFace(placed.center)
  if (centreOn && outline.every(onFace)) return null
  const room = centreOn && triangles.length > 0 ? roomAround(triangles, tolerance) : null
  const fits =
    room !== null && Number.isFinite(room) && room > tolerance
      ? placed.shape.kind === "disc"
        ? `Use a radius of at most ${formatQuantity(room * 0.99, "length")}, or move the centre further from the edge.`
        : `Make the sides at most ${formatQuantity(room * 0.99 * Math.SQRT2, "length")}, or move the centre further from the edge.`
      : "Move the centre onto the face, or make the patch smaller."
  return loadpathError(
    "PatchOffFace",
    centreOn
      ? `${label} runs off ${where}: part of it is over an edge or a hole of that face.`
      : `${label}'s centre is not on ${where}.`,
    fits,
    room === null ? undefined : { room },
  )
}

/**
 * Whether a circle of `radius` about `center` lies on the flat face `host` (a bolt head's outline
 * round its hole): every sampled point of it inside the face's drawn triangles, or its box when
 * none are known. The inside of the circle may hold the hole; only the outline is tested.
 */
export const circleOnFace = (
  geometry: LoadedGeometry,
  host: FaceInfo,
  center: Vec3,
  radius: number,
): boolean => {
  if (host.kind !== "plane") return false
  const frame = patchFrame(host.normal)
  if (frame === null) return false
  const placed: PlacedPatch = { host, frame, center, shape: { kind: "disc", radius } }
  const tolerance = 1e-4 * geometry.diagonal
  const triangles = trianglesUv(geometry, placed)
  return patchOutline(center, placed.shape, frame, 64).every((p) => {
    const d = sub(p, center)
    const q: Uv = [dot(d, frame.u), dot(d, frame.v)]
    if (triangles.length === 0) {
      const { min, max } = host.bbox
      return p.every((x, k) => x >= (min[k] ?? 0) - tolerance && x <= (max[k] ?? 0) + tolerance)
    }
    return triangles.some(([a, b, c]) => inTriangle(q, a, b, c, tolerance))
  })
}

/** Whether two patches on the same face overlap (by their outlines, sampled). */
export const patchesOverlap = (a: PlacedPatch, b: PlacedPatch): boolean =>
  insidePatch(a.center, b.center, b.shape, b.frame) ||
  insidePatch(b.center, a.center, a.shape, a.frame) ||
  patchOutline(a.center, a.shape, a.frame, 32).some((p) =>
    insidePatch(p, b.center, b.shape, b.frame),
  ) ||
  patchOutline(b.center, b.shape, b.frame, 32).some((p) =>
    insidePatch(p, a.center, a.shape, a.frame),
  )

/** The patch a target is, placed on its host face; null for any other target or a misfit host. */
export const placedPatchOf = (target: Target, geometry: LoadedGeometry): PlacedPatch | null => {
  if (target.selector.by !== "patch") return null
  const host = geometry.faces.get(target.members[0].faces[0].id)
  return host === undefined ? null : placePatch(target.selector.patch, host)
}

/** A patch target's fit on its face now (after a re-import it may no longer fit); null if fine. */
export const patchTargetError = (
  target: Target,
  geometry: LoadedGeometry,
): LoadpathError | null => {
  if (target.selector.by !== "patch" || target.status === "lost") return null
  const placed = placedPatchOf(target, geometry)
  if (placed === null)
    return patchNeedsFlatFace(
      target.selector.patch,
      faceName(geometry.places, target.members[0].faces[0].id),
    )
  return patchFit(placed, geometry)
}
