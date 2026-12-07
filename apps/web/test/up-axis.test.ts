import { afterEach, describe, expect, it } from "vitest"
import { Vector3 } from "three"
import { floorBelow } from "@loadpath/viewport"
import { MockSessionClient } from "../src/client/mock/mock-session"
import {
  frameToModel,
  modelToFrame,
  modelToWorldUp,
  UP_TURN,
  upOf,
  worldToModelUp,
} from "../src/lib/up-frame"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"

/*
 * SolidWorks parts are Y up and opened lying on their back. Which way is up is a view setting
 * only: these check that a turn of the view is all it changes, that Front means the same view of
 * the model in both, and that the setting lives in the study (undoable, saved, agents' too).
 */

type V3 = readonly [number, number, number]
const close = (a: readonly number[], b: readonly number[]) =>
  a.forEach((x, i) => expect(x).toBeCloseTo(b[i] ?? 0, 9))

/** The three.js front view looks from world +Z, top from world +Y (CameraRig VIEW_DIR). */
const FRONT: V3 = [0, 0, 1]
const TOP: V3 = [0, 1, 0]

describe("the up axis turns only the view", () => {
  it("puts the model's up axis up the screen and Front where SolidWorks has it", () => {
    // Z up (Loadpath's default): Front looks from −Y, Top down Z.
    close(worldToModelUp("+Z", FRONT), [0, -1, 0])
    close(worldToModelUp("+Z", TOP), [0, 0, 1])
    // Y up (SolidWorks): Front looks from +Z at the XY plane, Top down Y.
    close(worldToModelUp("+Y", FRONT), [0, 0, 1])
    close(worldToModelUp("+Y", TOP), [0, 1, 0])
  })

  it("maps points both ways, for every axis, in both modes", () => {
    for (const up of ["+Z", "+Y"] as const)
      for (const p of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [3, -4, 5],
      ] as const) {
        close(worldToModelUp(up, modelToWorldUp(up, p)), p)
        close(frameToModel(up, modelToFrame(up, p)), p)
      }
  })

  it("turns the part's group exactly as the camera's mapping says", () => {
    // The scene nests the part as frame(−90° about X) ∘ UP_TURN[up]; it must agree with the
    // mapping the camera and triad use, or picks and labels would land beside the faces.
    for (const up of ["+Z", "+Y"] as const) {
      const [ax] = UP_TURN[up]
      const p = new Vector3(3, -4, 5).applyAxisAngle(new Vector3(1, 0, 0), ax)
      p.applyAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2)
      close(p.toArray(), modelToWorldUp(up, [3, -4, 5]))
    }
  })

  it("lays the grid under the model's up axis", () => {
    const positions = Float32Array.of(0, -7, 2, 10, 5, 9)
    expect(floorBelow(positions, null, 0, 0)).toBe(2)
    expect(floorBelow(positions, null, 0, 0, "y")).toBe(-7)
  })
})

describe("the up axis in the study", () => {
  let client: MockSessionClient | null = null
  afterEach(() => client?.close())

  it("opens the sample upright, and switches with study.set, undoably", async () => {
    client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    attachClient(client)
    await refresh()
    expect((await exec({ cmd: "geometry.import", path: "l-bracket.step" })).ok).toBe(true)
    // The sample's header names no program; it rests on its base, so it stays Z up.
    expect(upOf(useSession.getState().snapshot)).toBe("+Z")
    const faces = () => {
      const g = useSession.getState().snapshot?.geometry
      return g?.status === "loaded" ? g.faces : null
    }
    const before = faces()
    expect((await exec({ cmd: "study.set", up: "+Y" })).ok).toBe(true)
    expect(upOf(useSession.getState().snapshot)).toBe("+Y")
    // The geometry and every name stay in the file's own axes.
    expect(faces()).toEqual(before)
    expect(useSession.getState().snapshot?.history.at(-1)?.change).toBe(
      "Changed the view's up axis: +Z → +Y",
    )
    expect((await exec({ cmd: "history.undo" })).ok).toBe(true)
    expect(upOf(useSession.getState().snapshot)).toBe("+Z")
  })
})
