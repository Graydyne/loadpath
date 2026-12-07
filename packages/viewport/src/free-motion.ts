import type { FreeMotion } from "@loadpath/contracts"
import type { V3 } from "./plot"

/*
 * How an under-held part would move, drawn the same way in the app and the headless renderer:
 * a ghost of the part slid along each free direction, and an arc with an arrowhead about each free
 * turning axis. Pure: both draw from the poses and arcs made here, and say it in one phrase.
 */

const list = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`

/** "slide along Y and Z and turn about X": the motions as a verb phrase. */
export function freeMotionWords(motions: readonly FreeMotion[]): string {
  const part = (kind: FreeMotion["kind"], verb: string) => {
    const ms = motions.filter((m) => m.kind === kind)
    if (ms.length === 0) return null
    const named = [...new Set(ms.flatMap((m) => (m.axis ? [m.axis] : [])))]
    const tilted = ms.some((m) => m.axis === null)
    return `${verb} ${list([...named, ...(tilted ? ["a tilted axis"] : [])])}`
  }
  return list(
    [part("slide", "slide along"), part("turn", "turn about")].filter(
      (x): x is string => x !== null,
    ),
  )
}

/** "Free to slide along X and turn about Z.": what the app and a setup render say. */
export const freeMotionSentence = (motions: readonly FreeMotion[]): string =>
  motions.length === 0 ? "" : `Free to ${freeMotionWords(motions)}.`

const unit = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const times = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]

/** The motion's unit direction (slide) or axis (turn). */
const motionVector = (m: FreeMotion): V3 => unit(m.vector)

/** How far a slide moves the ghost, and how far a turn swings it, at full pose. */
export const SLIDE_SHARE = 0.14
export const TURN_DEGREES = 14

/**
 * A rigid pose of the part at `amount` (0 at rest, 1 fully moved) along one free motion, as a
 * row-major 3×4 matrix [R | t]: x' = R x + t.
 */
export function motionPose(
  m: FreeMotion,
  amount: number,
  part: { readonly centre: V3; readonly diagonal: number },
): readonly number[] {
  const v = motionVector(m)
  if (m.kind === "slide") {
    const t = times(v, part.diagonal * SLIDE_SHARE * amount)
    return [1, 0, 0, t[0], 0, 1, 0, t[1], 0, 0, 1, t[2]]
  }
  const a = (TURN_DEGREES * amount * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const [x, y, z] = v
  const k = 1 - c
  const r = [
    c + x * x * k,
    x * y * k - z * s,
    x * z * k + y * s,
    y * x * k + z * s,
    c + y * y * k,
    y * z * k - x * s,
    z * x * k - y * s,
    z * y * k + x * s,
    c + z * z * k,
  ]
  const p = m.through
  // t = p − R p, so points on the axis stay put.
  const rp: V3 = [
    (r[0] ?? 0) * p[0] + (r[1] ?? 0) * p[1] + (r[2] ?? 0) * p[2],
    (r[3] ?? 0) * p[0] + (r[4] ?? 0) * p[1] + (r[5] ?? 0) * p[2],
    (r[6] ?? 0) * p[0] + (r[7] ?? 0) * p[1] + (r[8] ?? 0) * p[2],
  ]
  const t = sub(p, rp)
  return [r[0], r[1], r[2], t[0], r[3], r[4], r[5], t[1], r[6], r[7], r[8], t[2]].map((n) => n ?? 0)
}

/** A point moved by a pose from `motionPose`. */
export const applyPose = (pose: readonly number[], p: V3): V3 => [
  (pose[0] ?? 1) * p[0] + (pose[1] ?? 0) * p[1] + (pose[2] ?? 0) * p[2] + (pose[3] ?? 0),
  (pose[4] ?? 0) * p[0] + (pose[5] ?? 1) * p[1] + (pose[6] ?? 0) * p[2] + (pose[7] ?? 0),
  (pose[8] ?? 0) * p[0] + (pose[9] ?? 0) * p[1] + (pose[10] ?? 1) * p[2] + (pose[11] ?? 0),
]

/** What to draw for one free motion: a polyline ending in an arrowhead at `tip` along `dir`. */
export interface MotionMark {
  readonly motion: FreeMotion
  /** Points of the shaft, tail first: two for a slide, an arc for a turn. */
  readonly path: readonly V3[]
  readonly tip: V3
  /** Unit direction of the arrowhead at the tip. */
  readonly dir: V3
}

/**
 * The arrow or arc for each free motion. A slide's arrow starts just past the part along its
 * direction; a turn's arc goes 240° round its axis, at a radius that clears the part's middle,
 * centred where the axis passes nearest the part's centre.
 */
export function motionMarks(
  motions: readonly FreeMotion[],
  part: { readonly centre: V3; readonly diagonal: number },
): readonly MotionMark[] {
  const d = part.diagonal
  return motions.map((m, i) => {
    const v = motionVector(m)
    if (m.kind === "slide") {
      const from = add(part.centre, times(v, d * 0.55))
      const tip = add(from, times(v, d * 0.22))
      return { motion: m, path: [from, tip], tip, dir: v }
    }
    const through = m.through
    const foot = add(through, times(v, dot(sub(part.centre, through), v)))
    const helper: V3 = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    const u = unit(cross(v, helper))
    const w = cross(v, u)
    const off = Math.hypot(...sub(part.centre, foot))
    const radius = Math.min(d * 0.6, Math.max(d * 0.32, off)) + i * d * 0.04
    const SPAN = (240 * Math.PI) / 180
    const steps = 40
    const path: V3[] = Array.from({ length: steps + 1 }, (_, k) => {
      const a = (k / steps) * SPAN
      return add(foot, add(times(u, Math.cos(a) * radius), times(w, Math.sin(a) * radius)))
    })
    const tip = path[steps] ?? foot
    const dir = unit(add(times(u, -Math.sin(SPAN)), times(w, Math.cos(SPAN))))
    return { motion: m, path, tip, dir }
  })
}
