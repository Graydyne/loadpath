import { describe, expect, it } from "vitest"
import { focusOn, placePart, project, viewBasis } from "../../src/headless/camera"

/*
 * Where the part sits in a render. A tall, thin frame was fitted into the space right of the
 * legend, so the left half of the picture stayed empty (PROBLEMS.md P11): a part that clears the
 * legend is centred on the whole picture instead.
 */

const box = (sx: number, sy: number, sz: number) => {
  const out: number[] = []
  for (let i = 0; i < 8; i++) out.push(i & 1 ? sx : 0, i & 2 ? sy : 0, i & 4 ? sz : 0)
  return Float32Array.from(out)
}

/** Screen x range of the points under a projection. */
const spanX = (points: Float32Array, p: ReturnType<typeof placePart>) => {
  const xs: number[] = []
  for (let i = 0; i < points.length; i += 3)
    xs.push(project(p, points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0)[0])
  return [Math.min(...xs), Math.max(...xs)] as const
}

const area = { x: 16, y: 60, w: 1200 - 32, h: 800 - 90 }

describe("placePart", () => {
  it("centres a tall, thin part on the picture when it clears the legend", () => {
    const frame = box(10, 2, 300)
    const p = placePart(viewBasis("iso"), frame, [], area, 240)
    const [l, r] = spanX(frame, p)
    expect(l).toBeGreaterThan(240)
    expect((l + r) / 2).toBeCloseTo(area.x + area.w / 2, 0)
  })

  it("keeps a wide part right of the legend", () => {
    const plate = box(300, 200, 5)
    const p = placePart(viewBasis("iso"), plate, [], area, 240)
    const [l, r] = spanX(plate, p)
    expect(l).toBeGreaterThanOrEqual(240 - 1e-6)
    expect(r).toBeLessThanOrEqual(area.x + area.w + 1e-6)
  })
})

describe("focusOn", () => {
  it("brings the spot toward the middle with the whole part still in the picture", () => {
    const frame = box(100, 60, 300)
    const basis = viewBasis("iso")
    const whole = placePart(basis, frame, [], area, 0)
    const at = [100, 60, 0] as const
    const close = focusOn(whole, frame, at, area)
    const middle = [area.x + area.w / 2, area.y + area.h / 2] as const
    const off = (p: typeof whole) => {
      const [x, y] = project(p, at[0], at[1], at[2])
      return Math.hypot(x - middle[0], y - middle[1])
    }
    expect(off(close)).toBeLessThan(off(whole))
    for (let i = 0; i < frame.length; i += 3) {
      const [x, y] = project(close, frame[i] ?? 0, frame[i + 1] ?? 0, frame[i + 2] ?? 0)
      expect(x).toBeGreaterThanOrEqual(area.x)
      expect(x).toBeLessThanOrEqual(area.x + area.w)
      expect(y).toBeGreaterThanOrEqual(area.y)
      expect(y).toBeLessThanOrEqual(area.y + area.h)
    }
  })
})
