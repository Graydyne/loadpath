import { describe, expect, it } from "vitest"
import { OrthographicCamera, Vector3 } from "three"
import { groundGrid, type GridView } from "@loadpath/viewport"
import {
  gridViewOfProjection,
  project,
  type Projection,
  VIEW_NAMES,
  viewBasis,
  viewBasisUp,
} from "@loadpath/viewport/headless"
import { modelToWorldUp } from "../src/lib/up-frame"
import { gridViewOf } from "../src/components/viewport/grid-view"

/*
 * The app's ground grid (a shader, fed from the three.js camera) and the headless picture's (fed
 * from its projection) are the same grid only if both build the same GridView for the same view.
 */

/** Model (Z up) to the app's world (Y up): the model group's −90° turn about X. */
const toWorld = ([x, y, z]: readonly number[]) => new Vector3(x, z, -(y ?? 0))

/** The app's camera showing what a headless projection shows. */
function cameraFor(p: Projection, width: number, height: number, target: Vector3) {
  const halfW = width / (2 * p.scale)
  const halfH = height / (2 * p.scale)
  const camera = new OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 1e4)
  camera.up.copy(toWorld(p.basis.up))
  camera.position.copy(target).addScaledVector(toWorld(p.basis.toward), 500)
  camera.lookAt(target)
  return camera
}

const close = (a: GridView, b: GridView) => {
  expect(a.halfHeight).toBeCloseTo(b.halfHeight, 9)
  expect(a.floor).toBe(b.floor)
  for (const i of [0, 1, 2]) {
    expect(a.target[i]).toBeCloseTo(b.target[i] ?? NaN, 6)
    expect(a.toward[i]).toBeCloseTo(b.toward[i] ?? NaN, 9)
  }
}

describe("the app and the headless picture draw the same grid", () => {
  const [width, height] = [1200, 800]
  for (const name of VIEW_NAMES)
    it(`for the ${name} view`, () => {
      const p: Projection = { basis: viewBasis(name), scale: 3.7, offsetX: 640, offsetY: 380 }
      const headless = gridViewOfProjection(p, width, height, -12)
      const target = toWorld(headless.target)
      const app = gridViewOf(cameraFor(p, width, height, target), target, -12)
      close(app, headless)
      expect(groundGrid(app).levels).toEqual(groundGrid(headless).levels)
      expect(groundGrid(app).extent).toBe(groundGrid(headless).extent)
    })

  it("whatever depth the app's orbit centre has along the line of sight", () => {
    const p: Projection = { basis: viewBasis("iso"), scale: 2, offsetX: 600, offsetY: 400 }
    const headless = groundGrid(gridViewOfProjection(p, width, height, 0))
    const deeper = toWorld(gridViewOfProjection(p, width, height, 0).target).addScaledVector(
      toWorld(p.basis.toward),
      -37,
    )
    const app = groundGrid(gridViewOf(cameraFor(p, width, height, deeper), deeper, 0))
    expect(app.centre[0]).toBeCloseTo(headless.centre[0], 6)
    expect(app.centre[1]).toBeCloseTo(headless.centre[1], 6)
  })
})

// Report and headless pictures drew a Y-up (SolidWorks) part on its back while the app stood it
// up: the headless basis ignored the study's `up`. Both now turn by @loadpath/viewport up.ts.
describe("the app and the headless picture stand the part the same way up", () => {
  const [width, height] = [1200, 800]
  const points = [
    [0, 0, 0],
    [40, 0, 0],
    [0, 25, 0],
    [0, 0, 10],
    [12, -7, 31],
  ] as const
  for (const up of ["+Z", "+Y"] as const)
    for (const name of VIEW_NAMES)
      it(`${up} up, ${name} view: every model point lands on the same pixel`, () => {
        const frame: Projection = { basis: viewBasis(name), scale: 3, offsetX: 620, offsetY: 410 }
        const model: Projection = { ...frame, basis: viewBasisUp(name, up) }
        const target = toWorld(gridViewOfProjection(frame, width, height, 0).target)
        const camera = cameraFor(frame, width, height, target)
        camera.updateMatrixWorld()
        for (const m of points) {
          const ndc = new Vector3(...modelToWorldUp(up, m)).project(camera)
          const [hx, hy] = project(model, m[0], m[1], m[2])
          expect(((ndc.x + 1) / 2) * width).toBeCloseTo(hx, 6)
          expect(((1 - ndc.y) / 2) * height).toBeCloseTo(hy, 6)
        }
      })

  it("shows a Y-up part's +Y pointing up the picture", () => {
    const p: Projection = { basis: viewBasisUp("-Y", "+Y"), scale: 1, offsetX: 0, offsetY: 0 }
    const [, yTop] = project(p, 0, 10, 0)
    expect(yTop).toBeLessThan(0)
  })
})
