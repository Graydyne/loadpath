import { describe, expect, it } from "vitest"
import { createLoadQueue } from "../src/gallery/load-queue"
import { frameHeight, frameWidth } from "../src/gallery/frame-size"
import { mergeHeights } from "../scripts/states/heights.ts"

describe("gallery load queue", () => {
  it("starts at most `limit` frames at once, in the order they asked", () => {
    const q = createLoadQueue(2)
    const started: string[] = []
    const [a, , c] = ["a", "b", "c", "d"].map((id) => q.request(() => started.push(id)))
    expect(started).toEqual(["a", "b"])
    a?.()
    expect(started).toEqual(["a", "b", "c"])
    a?.() // releasing twice frees one slot, not two
    expect(started).toEqual(["a", "b", "c"])
    c?.()
    expect(started).toEqual(["a", "b", "c", "d"])
  })

  it("drops a queued frame that scrolled away before its turn", () => {
    const q = createLoadQueue(1)
    const started: string[] = []
    const a = q.request(() => started.push("a"))
    const b = q.request(() => started.push("b"))
    q.request(() => started.push("c"))
    b()
    a()
    expect(started).toEqual(["a", "c"])
  })
})

describe("gallery frame size", () => {
  it("starts a frame at its recorded height, so it does not jump when it loads", () => {
    expect(frameHeight("tree-full", { "tree-full": 517 })).toBe(517)
  })

  it("falls back to a fixed height for an entry nobody has recorded yet", () => {
    expect(frameHeight("new-entry", {})).toBe(200)
  })

  it("is as wide as the entry, plus the frame's padding", () => {
    expect(frameWidth({ width: 300 })).toBe(332)
    expect(frameWidth({})).toBe(452)
  })
})

describe("recorded heights", () => {
  it("keeps the taller theme, so neither frame of a row is cut off", () => {
    expect(
      mergeHeights({}, [
        { id: "a", height: 300 },
        { id: "a", height: 320.4 },
      ]),
    ).toEqual({ a: 321 })
  })

  it("replaces an entry's old height and keeps entries this run did not render", () => {
    expect(mergeHeights({ a: 100, b: 200 }, [{ id: "a", height: 150 }])).toEqual({
      a: 150,
      b: 200,
    })
  })

  it("drops entries that are no longer in the gallery, sorted by id", () => {
    expect(mergeHeights({ gone: 1, b: 2 }, [{ id: "a", height: 3 }], new Set(["a", "b"]))).toEqual({
      a: 3,
      b: 2,
    })
    expect(Object.keys(mergeHeights({ c: 1, a: 2 }, []))).toEqual(["a", "c"])
  })
})
