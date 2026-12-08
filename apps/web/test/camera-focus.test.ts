import { describe, expect, it } from "vitest"
import { hiddenFrom } from "@loadpath/viewport"
import {
  FOCUS_MS,
  focusOrbit,
  orbitAt,
  poseAt,
  RETARGET_MS,
  startMove,
  type Orbit,
} from "../src/lib/camera-focus"

/*
 * Where the camera goes to show a spot. "Show weakest spot" once kept the view direction, so a
 * spot under the base stayed hidden behind the part however close the camera came.
 */

type V3 = readonly [number, number, number]

const box = (min: V3, max: V3, positions: number[], indices: number[]) => {
  const o = positions.length / 3
  for (let i = 0; i < 8; i++)
    positions.push(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2])
  const quads = [
    [0, 1, 3, 2],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 3, 7, 5],
  ]
  for (const [a = 0, b = 0, c = 0, d = 0] of quads)
    indices.push(o + a, o + b, o + c, o + a, o + c, o + d)
}
const positions: number[] = []
const indices: number[] = []
box([0, 0, 0], [60, 40, 5], positions, indices)
box([0, 0, 0], [60, 5, 30], positions, indices)
const bracket = { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }

/** The part's bounding sphere, as CameraRig fits it (radius × 1.18 to the screen's half). */
const whole = { centre: [30, 20, 15] as V3, radius: Math.hypot(30, 20, 15), fill: 1 / 1.18 }

/** The app's default view, from (+X, −Y, +Z) in model coordinates. */
const iso: V3 = [1, -1, 0.8]
const unit = (v: V3) => Math.hypot(...v)

describe("focusOrbit", () => {
  it("turns the camera to see a spot the current view cannot", () => {
    const under: V3 = [15.29, 19.3, 0]
    expect(hiddenFrom(bracket, under, iso)).toBe(true)
    const to = focusOrbit(bracket, under, { target: [30, 20, 10], dir: iso, zoom: 1 }, whole)
    expect(hiddenFrom(bracket, under, to.dir)).toBe(false)
    // The part stays whole on screen: the spot is shown in the bracket, not instead of it.
    const reach = Math.hypot(...to.target.map((x, i) => x - (whole.centre[i] ?? 0)))
    expect((reach + whole.radius) * to.zoom).toBeLessThanOrEqual(whole.radius * 1.18 + 1e-9)
    expect(Math.hypot(...to.target.map((x, i) => x - (under[i] ?? 0)))).toBeLessThan(
      Math.hypot(...whole.centre.map((x, i) => x - (under[i] ?? 0))),
    )
  })

  it("keeps the direction when the spot is already in sight", () => {
    const front: V3 = [34.6, 0, 15.4]
    const to = focusOrbit(bracket, front, { target: [30, 20, 10], dir: iso, zoom: 1 }, whole)
    expect(to.dir.map((x) => x * unit(iso))).toEqual(iso.map((x) => expect.closeTo(x, 9)))
  })
})

describe("orbitAt", () => {
  const from: Orbit = { target: [0, 0, 0], dir: [1, 0, 0], zoom: 1 }
  const to: Orbit = { target: [10, 0, 0], dir: [0, 0, 1], zoom: 4 }

  it("starts and ends at the two poses, and stays on the orbit between", () => {
    expect(orbitAt(from, to, 0)).toEqual(from)
    expect(orbitAt(from, to, 1)).toEqual(to)
    const mid = orbitAt(from, to, 0.5)
    expect(unit(mid.dir)).toBeCloseTo(1, 9)
    expect(mid.target[0]).toBeCloseTo(5, 9)
    expect(mid.zoom).toBeCloseTo(2, 9)
  })

  it("takes under a second", () => {
    expect(FOCUS_MS).toBeLessThan(1000)
  })
})

// Pressing a view key while the camera was still turning started the new move from rest (an
// ease-in-out), so the camera stopped mid-turn and crept off again: from 1.2 to 0.01 degrees a
// frame. A move that replaces one under way leaves at the speed the camera has; a move from rest
// still starts and lands gently.
/** Degrees the camera turns in the 60 Hz frame that ends at `at`. */
const turn = (m: ReturnType<typeof startMove>, at: number) => {
  const [a, b] = [poseAt(m, at - 1000 / 60).pose.dir, poseAt(m, at).pose.dir]
  const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (unit(a) * unit(b))
  return (Math.acos(Math.min(1, cos)) * 180) / Math.PI
}

describe("camera moves", () => {
  const isoView: Orbit = { target: [0, 0, 0], dir: [0.6, -0.6, 0.6], zoom: 1 }
  const front: Orbit = { target: [0, 0, 0], dir: [0, -1, 0], zoom: 1 }
  const left: Orbit = { target: [0, 0, 0], dir: [-1, 0, 0], zoom: 1 }
  it("start gently from rest and land on the view", () => {
    const m = startMove(isoView, front, 0, null)
    expect(m.ms).toBe(FOCUS_MS)
    expect(turn(m, 1000 / 60)).toBeLessThan(0.1)
    expect(poseAt(m, FOCUS_MS / 2).done).toBe(false)
    expect(poseAt(m, FOCUS_MS)).toEqual({ pose: front, done: true })
  })

  it("keep the camera's speed when they replace a move under way", () => {
    for (const pressedAt of [100, 200, 350, 500]) {
      const first = startMove(isoView, front, 0, null)
      const before = turn(first, pressedAt)
      const second = startMove(poseAt(first, pressedAt).pose, left, pressedAt, first)
      const after = turn(second, pressedAt + 1000 / 60)
      expect(second.ms).toBe(RETARGET_MS)
      expect(after).toBeGreaterThan(before * 0.6)
      expect(after).toBeLessThan(Math.max(before * 1.6, 3))
      expect(poseAt(second, pressedAt + RETARGET_MS)).toEqual({ pose: left, done: true })
    }
  })
})
