import { describe, expect, it } from "vitest"
import { viewportPhase } from "../src/lib/viewport-phase"
import { NO_LOAD, reduceSceneLoad, type SceneLoad } from "../src/state/scene-load"

const failedLoad = (key: string): SceneLoad => ({ state: "failed", key, error: "network down" })

// The demo dry run: for 2–3 s after the import the tree was full but the view was empty, with a
// stray dot near the bottom-left (the agent cursor, drawn before there was a canvas to place it
// on). One phase decides what the view draws, and every layer over the canvas reads it.
describe("viewportPhase", () => {
  const loaded = { geometry: { status: "loaded", tessellation: { positions: "blob-1" } } } as never
  it("is empty with no part, loading until the part's scene arrives, then ready", () => {
    expect(viewportPhase(null, null, NO_LOAD)).toBe("empty")
    expect(viewportPhase({ geometry: { status: "none" } } as never, null, NO_LOAD)).toBe("empty")
    expect(viewportPhase(loaded, null, NO_LOAD)).toBe("loading")
    expect(viewportPhase(loaded, { key: "blob-0" } as never, NO_LOAD)).toBe("loading")
    expect(viewportPhase(loaded, { key: "blob-1" } as never, NO_LOAD)).toBe("ready")
  })
  it("says the scene failed rather than loading forever", () => {
    expect(viewportPhase(loaded, null, failedLoad("blob-1"))).toBe("error")
  })
  // State-machine audit #8: an earlier part's failure is not this part's.
  it("loads a new part after an older one failed", () => {
    expect(viewportPhase(loaded, null, failedLoad("blob-0"))).toBe("loading")
  })
})

const want = (key: string | null, loaded: string | null = null) =>
  ({ type: "want", key, loaded }) as const

describe("reduceSceneLoad", () => {
  it("ignores a reply for a scene the snapshot no longer names", () => {
    const old = reduceSceneLoad(NO_LOAD, want("blob-1"))
    const next = reduceSceneLoad(old, want("blob-2"))
    expect(reduceSceneLoad(next, { type: "loaded", key: "blob-1" })).toBe(next)
    expect(reduceSceneLoad(next, { type: "failed", key: "blob-1", error: "x" })).toBe(next)
  })
  it("does not retry a failed scene until the snapshot names another", () => {
    const loading = reduceSceneLoad(NO_LOAD, want("blob-1"))
    const failed = reduceSceneLoad(loading, { type: "failed", key: "blob-1", error: "x" })
    expect(reduceSceneLoad(failed, want("blob-1"))).toBe(failed)
    expect(reduceSceneLoad(failed, want("blob-2")).state).toBe("loading")
    expect(reduceSceneLoad(failed, want(null))).toBe(NO_LOAD)
  })
})
