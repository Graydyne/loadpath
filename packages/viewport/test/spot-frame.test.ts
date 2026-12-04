import { describe, expect, it } from "vitest"
import { spotFrame } from "../src"

/*
 * How a picture of one spot is framed, in the app and in renders. Closing in 2.2 times on the
 * weakest spot filled the screen with the base, so the part no longer read as a bracket: the
 * whole part stays in view, and the spot comes as near the middle as that allows.
 */

type V3 = readonly [number, number, number]
const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const centre: V3 = [0, 0, 0]
const radius = 50
const fill = 1 / 1.18

/** True when the part's bounding sphere is inside the view the frame gives. */
const wholeInView = (f: ReturnType<typeof spotFrame>) =>
  (dist(f.target, centre) + radius) * f.zoom <= radius / fill + 1e-9

describe("spotFrame", () => {
  it("centres a spot near the middle and comes closer, keeping the part in view", () => {
    const at: V3 = [5, 0, 0]
    const f = spotFrame(centre, radius, at, fill)
    expect(f.target).toEqual(at)
    expect(f.zoom).toBeGreaterThan(1)
    expect(wholeInView(f)).toBe(true)
  })

  it("moves toward a spot at the edge only as far as keeps the part in view", () => {
    const at: V3 = [0, 0, -50]
    const f = spotFrame(centre, radius, at, fill)
    expect(f.zoom).toBe(1)
    expect(wholeInView(f)).toBe(true)
    expect(dist(f.target, at)).toBeLessThan(dist(centre, at))
    expect(dist(f.target, centre)).toBeGreaterThan(0)
  })
})
