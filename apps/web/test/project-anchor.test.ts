import { describe, expect, it } from "vitest"
import { Group, OrthographicCamera, Vector3 } from "three"
import { projectToScreen } from "../src/components/viewport/frame"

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
