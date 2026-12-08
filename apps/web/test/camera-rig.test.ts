import { describe, expect, it } from "vitest"
import { Vector3 } from "three"
import { OPENING_VIEW, placementDir, viewUp } from "../src/components/viewport/CameraRig"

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

// The robot arm link opened nearly edge-on from the front: fit kept the direction from the part's
// centre (100 mm along X) to the canvas's starting camera, which looks at the origin, not the part.
describe("placementDir", () => {
  const iso = new Vector3(1, 0.8, 1).normalize()
  const start = new Vector3(120, 100, 120)

  it("opens a part in the iso view, wherever it sits in its file", () => {
    expect(OPENING_VIEW).toBe("iso")
    expect(placementDir("fit", null).toArray()).toEqual(iso.toArray())
    // What the old rule did with the sample, for the record: a low front view.
    const old = start
      .clone()
      .sub(new Vector3(100, -0.5, 0))
      .normalize()
    expect(old.angleTo(iso)).toBeGreaterThan(0.5)
  })

  it("keeps the direction the camera holds once the rig has placed it", () => {
    const held = { position: new Vector3(100, 0, 50), target: new Vector3(100, 0, 0) }
    expect(placementDir("fit", held).toArray()).toEqual([0, 0, 1])
  })

  it("turns to a standard view whatever the camera holds", () => {
    const held = { position: new Vector3(0, 0, 9), target: new Vector3() }
    expect(placementDir("top", held).toArray()).toEqual([0, 1, 0])
    expect(placementDir("iso", null).toArray()).toEqual(iso.toArray())
  })
})
