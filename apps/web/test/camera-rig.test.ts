import { describe, expect, it } from "vitest"
import { Vector3 } from "three"
import { viewUp } from "../src/components/viewport/CameraRig"

// Fit (F) passed the raw camera offset (y ≈ 70) to a check meant for a unit vector, so every fit
// took the top view's up vector and rolled the part onto its side: model Y pointed up the screen.
describe("viewUp", () => {
  it("keeps world Y up for any direction that is not straight down or up, whatever its length", () => {
    expect(viewUp(new Vector3(90, 75, 72)).toArray()).toEqual([0, 1, 0])
    expect(viewUp(new Vector3(1, 0.8, 1)).toArray()).toEqual([0, 1, 0])
  })
  it("uses the model's Y for the top and bottom views", () => {
    expect(viewUp(new Vector3(0, 40, 0)).toArray()).toEqual([0, 0, -1])
    expect(viewUp(new Vector3(0, -1, 0)).toArray()).toEqual([0, 0, 1])
  })
})
