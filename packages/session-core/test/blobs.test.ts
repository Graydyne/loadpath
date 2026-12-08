import { describe, expect, it } from "@effect/vitest"
import { createBlobStore } from "../src/index.ts"

/*
 * Blob ids are served from one HTTP route for every tab of a workspace, and clients cache blobs by
 * id, so two sessions must never publish the same id.
 */

describe("blob ids", () => {
  it("differ between stores that publish the same group", () => {
    const array = { array: new Float32Array([1, 2, 3]), itemSize: 3 }
    const a = createBlobStore().publish("results", { positions: array })
    const b = createBlobStore().publish("results", { positions: array })
    expect(a.positions).not.toBe(b.positions)
  })
})
