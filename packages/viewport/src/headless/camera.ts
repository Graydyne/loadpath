import type { UpAxis } from "@loadpath/contracts"
import { frameToModel } from "../up"
export type V3 = readonly [number, number, number]

export const VIEW_NAMES = ["iso", "+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export type ViewName = (typeof VIEW_NAMES)[number]

/** Orthonormal camera frame. `toward` points from the model to the camera. */
export interface ViewBasis {
  readonly right: V3
  readonly up: V3
  readonly toward: V3
}

const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}

/**
 * Z is up (CAD convention). "+X" looks from the +X side toward the origin (SolidWorks "Right"),
 * "-Y" is the front view, "+Z" the top view, and "iso" looks from (+X, −Y, +Z).
 */
const SETUP: Record<ViewName, { toward: V3; up: V3; label: string }> = {
  iso: { toward: [1, -1, 1], up: [0, 0, 1], label: "Isometric" },
  "+X": { toward: [1, 0, 0], up: [0, 0, 1], label: "Right (+X)" },
  "-X": { toward: [-1, 0, 0], up: [0, 0, 1], label: "Left (−X)" },
  "+Y": { toward: [0, 1, 0], up: [0, 0, 1], label: "Back (+Y)" },
  "-Y": { toward: [0, -1, 0], up: [0, 0, 1], label: "Front (−Y)" },
  "+Z": { toward: [0, 0, 1], up: [0, 1, 0], label: "Top (+Z)" },
  "-Z": { toward: [0, 0, -1], up: [0, 1, 0], label: "Bottom (−Z)" },
}

export const viewLabel = (v: ViewName): string => SETUP[v].label

export function viewBasis(v: ViewName): ViewBasis {
  const s = SETUP[v]
  const toward = norm(s.toward)
  const k = s.up[0] * toward[0] + s.up[1] * toward[1] + s.up[2] * toward[2]
  const up = norm([s.up[0] - k * toward[0], s.up[1] - k * toward[1], s.up[2] - k * toward[2]])
  const forward: V3 = [-toward[0], -toward[1], -toward[2]]
  return { right: norm(cross(forward, up)), up, toward }
}

/**
 * The view's basis in the model's own axes, for a part that stands `up` in the picture: the
 * standard view of the Z-up frame, turned back into the model (../up.ts).
 */
export function viewBasisUp(v: ViewName, up: UpAxis): ViewBasis {
  const b = viewBasis(v)
  return {
    right: frameToModel(up, b.right),
    up: frameToModel(up, b.up),
    toward: frameToModel(up, b.toward),
  }
}

/** Orthographic projection: world → pixel coordinates (y down) plus depth (larger is nearer). */
export interface Projection {
  readonly basis: ViewBasis
  /** Pixels per model unit. */
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
}

export const project = (
  p: Projection,
  x: number,
  y: number,
  z: number,
): [number, number, number] => {
  const { right: r, up: u, toward: t } = p.basis
  return [
    p.offsetX + (x * r[0] + y * r[1] + z * r[2]) * p.scale,
    p.offsetY - (x * u[0] + y * u[1] + z * u[2]) * p.scale,
    x * t[0] + y * t[1] + z * t[2],
  ]
}

/** Fit points (xyz triples) into the pixel rectangle [x0, x0+w] × [y0, y0+h] with a margin. */
export function fitProjection(
  basis: ViewBasis,
  points: Float32Array,
  extra: readonly V3[],
  rect: { x: number; y: number; w: number; h: number },
  fill = 0.86,
): Projection {
  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity
  const visit = (x: number, y: number, z: number) => {
    const u = x * basis.right[0] + y * basis.right[1] + z * basis.right[2]
    const v = x * basis.up[0] + y * basis.up[1] + z * basis.up[2]
    if (u < minU) minU = u
    if (u > maxU) maxU = u
    if (v < minV) minV = v
    if (v > maxV) maxV = v
  }
  for (let i = 0; i + 2 < points.length; i += 3)
    visit(points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0)
  for (const p of extra) visit(p[0], p[1], p[2])
  if (!Number.isFinite(minU))
    return { basis, scale: 1, offsetX: rect.x + rect.w / 2, offsetY: rect.y + rect.h / 2 }
  const spanU = Math.max(maxU - minU, 1e-9)
  const spanV = Math.max(maxV - minV, 1e-9)
  const scale = Math.min((rect.w * fill) / spanU, (rect.h * fill) / spanV)
  return {
    basis,
    scale,
    offsetX: rect.x + rect.w / 2 - ((minU + maxU) / 2) * scale,
    offsetY: rect.y + rect.h / 2 + ((minV + maxV) / 2) * scale,
  }
}

/** The leftmost pixel x of the points (and extra points) under a projection. */
function leftEdge(p: Projection, points: Float32Array, extra: readonly V3[]): number {
  let min = Infinity
  for (let i = 0; i + 2 < points.length; i += 3)
    min = Math.min(min, project(p, points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0)[0])
  for (const q of extra) min = Math.min(min, project(p, q[0], q[1], q[2])[0])
  return min
}

/**
 * Fit the part into `area`, centred on it, when it then stays right of `clearOf` (the legend's
 * right edge); otherwise fit it into the part of `area` right of `clearOf`. A tall, thin part
 * is centred on the picture instead of leaving the space beside the legend empty.
 */
export function placePart(
  basis: ViewBasis,
  points: Float32Array,
  extra: readonly V3[],
  area: { x: number; y: number; w: number; h: number },
  clearOf: number,
  fill = 0.86,
): Projection {
  const centred = fitProjection(basis, points, extra, area, fill)
  if (clearOf <= area.x || leftEdge(centred, points, extra) >= clearOf) return centred
  const right = area.x + area.w
  return fitProjection(basis, points, extra, { ...area, x: clearOf, w: right - clearOf }, fill)
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/**
 * A picture of one spot with the whole part still in it, as the app's camera frames it
 * (spotFrame): `at` in the middle of `area`, as close as keeps every point inside; a spot too
 * near the part's edge for that is moved toward the middle only as far as the part allows, at
 * the fit's scale.
 */
export function focusOn(
  whole: Projection,
  points: Float32Array,
  at: V3,
  area: { x: number; y: number; w: number; h: number },
): Projection {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i + 2 < points.length; i += 3) {
    const [x, y] = project(whole, points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0)
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const [sx, sy] = project(whole, at[0], at[1], at[2])
  const mx = area.x + area.w / 2
  const my = area.y + area.h / 2
  // Centred on the spot, the part fits up to this many times closer.
  const zoom = Math.min(
    area.w / 2 / Math.max(sx - x0, x1 - sx, 1e-9),
    area.h / 2 / Math.max(sy - y0, y1 - sy, 1e-9),
  )
  if (zoom >= 1) {
    const scaled = { ...whole, scale: whole.scale * zoom, offsetX: 0, offsetY: 0 }
    const [x, y] = project(scaled, at[0], at[1], at[2])
    return { ...scaled, offsetX: mx - x, offsetY: my - y }
  }
  const dx = clamp(mx - sx, area.x - x0, area.x + area.w - x1)
  const dy = clamp(my - sy, area.y - y0, area.y + area.h - y1)
  return { ...whole, offsetX: whole.offsetX + dx, offsetY: whole.offsetY + dy }
}
