import { afterEach, describe, expect, it } from "vitest"
import { deformAt, glideAt } from "../src/components/viewport/frame"

// Moving things in the 3D view stop under prefers-reduced-motion, read when they move, so turning
// the setting on while the app is open takes effect without a reload. The agent's pointer used to
// glide regardless, and the deformation loop read the setting once, when the module loaded.
const prefersReduced = (on: boolean) => {
  globalThis.matchMedia = ((query: string) => ({
    matches: on && query.includes("prefers-reduced-motion: reduce"),
  })) as unknown as typeof matchMedia
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, "matchMedia")
})

describe("motion in the 3D view", () => {
  it("loops the deformation, and holds it at full scale once reduced motion is asked for", () => {
    prefersReduced(false)
    expect(deformAt(0.4, 1, true)).toBeLessThan(1)
    prefersReduced(true)
    expect(deformAt(0.4, 1, true)).toBe(1)
  })

  it("glides the agent's pointer, and puts it there at once under reduced motion", () => {
    prefersReduced(false)
    expect(glideAt(0)).toBe(0)
    expect(glideAt(0.1)).toBeGreaterThan(0)
    expect(glideAt(0.1)).toBeLessThan(1)
    expect(glideAt(10)).toBe(1)
    prefersReduced(true)
    expect(glideAt(0)).toBe(1)
  })
})
