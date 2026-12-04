import { describe, expect, it } from "vitest"
import { Group, OrthographicCamera, Vector3 } from "three"
import { hiddenFrom } from "@loadpath/viewport"
import { facingFrom, projectToScreen } from "../src/components/viewport/frame"

// Callouts were projected with the anchor's matrixWorld from the previous render. On the first
// on-demand frame that matrix was still identity, so the model's Z-up rotation was missing and
// the Max callout floated off the part (the singular spot near the axis barely moved, hiding it).
describe("projectToScreen", () => {
  it("uses the anchor's current world transform, even before any render", () => {
    const model = new Group()
    model.rotation.set(-Math.PI / 2, 0, 0)
    const anchor = new Group()
    model.add(anchor)
    const camera = new OrthographicCamera(-50, 50, 50, -50, -500, 500)
    camera.position.set(0, 0, 100)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    // Model (0, 0, 40) is world (0, 40, 0): 40 above the centre of a 100-unit view.
    const p = projectToScreen(anchor, new Vector3(0, 0, 40), camera, { width: 200, height: 200 })
    expect(p.x).toBeCloseTo(100)
    expect(p.y).toBeCloseTo(20)
    expect(p.visible).toBe(true)
  })
})

// The L-bracket's Max callout drew its leader to a point under the base, hidden by the part: the
// dot landed on the upright by hole2, 20 mm away. The headless renderer says "hidden in this
// view"; the app must ask the same question (hiddenFrom) with the direction it is looking from.
const quad = (a: number[], b: number[], c: number[], e: number[]) => [a, b, c, a, c, e]

describe("facingFrom", () => {
  it("is the direction toward the camera in the anchor's model space", () => {
    const model = new Group()
    model.rotation.set(-Math.PI / 2, 0, 0)
    const anchor = new Group()
    model.add(anchor)
    const camera = new OrthographicCamera(-50, 50, 50, -50, -500, 500)
    // The app's iso view: model (1, -1, 0.8) is world (1, 0.8, 1).
    camera.position.set(100, 80, 100)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const d = facingFrom(anchor, camera)
    const l = Math.hypot(1, 1, 0.8)
    expect(d.map((x) => x * l)).toEqual([1, -1, 0.8].map((x) => expect.closeTo(x, 6)))
    // Under the base of a 60x40x5 plate with a 60x5x30 upright: hidden from there.
    const base = [
      quad([0, 0, 0], [60, 0, 0], [60, 40, 0], [0, 40, 0]),
      quad([0, 0, 5], [60, 0, 5], [60, 40, 5], [0, 40, 5]),
    ].flat()
    const part = {
      positions: Float32Array.from(base.flat()),
      indices: Uint32Array.from(base.map((_, i) => i)),
    }
    expect(hiddenFrom(part, [15.29, 19.3, 0], d)).toBe(true)
  })
})
