import type { FaceId, FaceInfo } from "@loadpath/contracts"
import type { Orbit } from "./camera-focus"

/*
 * Normal To (SolidWorks Ctrl+8): look straight at the selected faces. A flat face is seen along
 * its outward normal; a hole, boss or cone along its axis. Pressing it again while already
 * looking straight at them turns to the other side, as SolidWorks does. Model coordinates.
 */

type V3 = readonly [number, number, number]

const norm = (v: V3): V3 | null => {
  const l = Math.hypot(v[0], v[1], v[2])
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : null
}

/** Where the camera looks straight at some faces from, and the middle of them. */
export interface FacesLook {
  /** Unit direction from the faces toward the camera, or null when they face every way. */
  readonly normal: V3 | null
  /** The faces' area-weighted centre. */
  readonly at: V3
  /** Half the diagonal of the box around them: how much there is to frame. */
  readonly radius: number
}

const axisOf = (f: FaceInfo): V3 | null =>
  f.kind === "cylinder" || f.kind === "cone" ? f.axis.direction : null

/**
 * The look at `faces`: the area-weighted sum of the flat faces' normals; with no flat face, the
 * first round face's axis. Null for no faces we know.
 */
export function facesLook(
  all: ReadonlyMap<string, FaceInfo>,
  faces: readonly FaceId[],
): FacesLook | null {
  const known = faces.flatMap((id) => {
    const f = all.get(id)
    return f === undefined ? [] : [f]
  })
  if (known.length === 0) return null
  let area = 0
  const at = [0, 0, 0]
  const sum = [0, 0, 0]
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const f of known) {
    area += f.area
    for (let k = 0; k < 3; k++) {
      at[k] = (at[k] ?? 0) + (f.centroid[k] ?? 0) * f.area
      lo[k] = Math.min(lo[k] ?? 0, f.bbox.min[k] ?? 0)
      hi[k] = Math.max(hi[k] ?? 0, f.bbox.max[k] ?? 0)
      if (f.kind === "plane") sum[k] = (sum[k] ?? 0) + (f.normal[k] ?? 0) * f.area
    }
  }
  const round = known.map(axisOf).find((a) => a !== null) ?? null
  const flat = norm([sum[0] ?? 0, sum[1] ?? 0, sum[2] ?? 0])
  const w = area > 0 ? area : 1
  return {
    normal: flat ?? (round === null ? null : norm(round)),
    at: [(at[0] ?? 0) / w, (at[1] ?? 0) / w, (at[2] ?? 0) / w],
    radius: Math.max(
      Math.hypot(
        (hi[0] ?? 0) - (lo[0] ?? 0),
        (hi[1] ?? 0) - (lo[1] ?? 0),
        (hi[2] ?? 0) - (lo[2] ?? 0),
      ) / 2,
      1e-3,
    ),
  }
}

/** Looking along a direction within this angle of the normal counts as already straight on. */
const STRAIGHT_ON = Math.cos((1 * Math.PI) / 180)

/**
 * The direction Normal To turns to from `current`: the normal, or the other side of it when the
 * camera already looks straight at the faces from there.
 */
export function normalToDir(current: Orbit, normal: V3): V3 {
  const d = current.dir
  const dot = d[0] * normal[0] + d[1] * normal[1] + d[2] * normal[2]
  return dot >= STRAIGHT_ON ? [-normal[0], -normal[1], -normal[2]] : normal
}

/** The standard view directions in model axes, for Normal To with nothing selected. */
const STANDARD: readonly V3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

/** The standard view nearest `dir`: Normal To with nothing selected squares the view up. */
export function nearestStandardDir(dir: V3): V3 {
  let best: V3 = STANDARD[0] ?? [1, 0, 0]
  let bestDot = -Infinity
  for (const s of STANDARD) {
    const dot = s[0] * dir[0] + s[1] * dir[1] + s[2] * dir[2]
    if (dot > bestDot) [best, bestDot] = [s, dot]
  }
  return best
}
