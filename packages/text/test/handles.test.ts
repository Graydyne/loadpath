import { describe, expect, it } from "vitest"
import { type FeatureHandle, withHandles } from "../src"

/*
 * People read "next to the front hole in the base"; agents act on "hole1". Agent text (MCP, CLI)
 * says both, the words first: "next to the front hole in the base (hole1)".
 */

const HANDLES: readonly FeatureHandle[] = [
  { handle: "hole1", words: ["the front hole in the base", "the front hole"] },
  { handle: "hole2", words: ["the back hole in the base", "the back hole"] },
]

describe("withHandles", () => {
  it("gives a feature's handle after its words, full or short", () => {
    expect(withHandles("the top of the base, next to the front hole", HANDLES)).toBe(
      "the top of the base, next to the front hole (hole1)",
    )
    expect(withHandles("the bore of the back hole in the base.", HANDLES)).toBe(
      "the bore of the back hole in the base (hole2).",
    )
    expect(withHandles("the edge of the front hole on the top of the base", HANDLES)).toBe(
      "the edge of the front hole (hole1) on the top of the base",
    )
  })

  it("says it once, however often the text is passed through", () => {
    const once = withHandles("Weakest next to the front hole in the base.", HANDLES)
    expect(withHandles(once, HANDLES)).toBe(once)
  })

  it("leaves text without features, and words that only start alike, alone", () => {
    expect(withHandles("the top of the base", HANDLES)).toBe("the top of the base")
    expect(withHandles("the front holes", HANDLES)).toBe("the front holes")
  })
})
