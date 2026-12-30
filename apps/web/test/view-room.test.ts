import { describe, expect, it } from "vitest"
import { framing, viewRoom } from "../src/lib/view-room"

const canvas = { width: 735, height: 556 }

describe("viewRoom", () => {
  it("is the whole canvas when nothing covers it", () => {
    expect(viewRoom(canvas, [])).toEqual({ l: 0, t: 0, r: 735, b: 556 })
  })

  it("is beside a tall panel", () => {
    expect(viewRoom(canvas, [{ l: 387, t: 0, r: 735, b: 556 }])).toEqual({
      l: 0,
      t: 0,
      r: 387,
      b: 556,
    })
  })

  it("is under a short panel, where the box is wider", () => {
    const room = viewRoom(canvas, [
      { l: 12, t: 12, r: 276, b: 52 },
      { l: 387, t: 68, r: 723, b: 150 },
    ])
    expect(room).toEqual({ l: 0, t: 150, r: 735, b: 556 })
  })

  it("takes a much larger box over one a little roomier, so the part stays near the middle", () => {
    // Beside the view cube 354 px fit; under it 340, across the whole canvas.
    const room = viewRoom(canvas, [
      { l: 12, t: 12, r: 276, b: 52 },
      { l: 285, t: 68, r: 381, b: 164 },
      { l: 145, t: 504, r: 591, b: 544 },
    ])
    expect(room).toEqual({ l: 0, t: 164, r: 735, b: 504 })
  })

  it("never overlaps a panel, wherever they are", () => {
    const taken = [
      { l: 12, t: 12, r: 276, b: 52 },
      { l: 12, t: 60, r: 220, b: 420 },
      { l: 285, t: 68, r: 381, b: 164 },
      { l: 387, t: 68, r: 723, b: 448 },
      { l: 145, t: 504, r: 591, b: 544 },
    ]
    const room = viewRoom(canvas, taken)
    for (const t of taken)
      expect(room.l >= t.r || room.r <= t.l || room.t >= t.b || room.b <= t.t).toBe(true)
  })

  it("falls back to the whole canvas when a panel covers all of it", () => {
    expect(viewRoom(canvas, [{ l: -5, t: -5, r: 900, b: 900 }])).toEqual({
      l: 0,
      t: 0,
      r: 735,
      b: 556,
    })
  })
})

describe("framing", () => {
  it("centres on the canvas with no room given", () => {
    expect(framing(canvas, null)).toEqual({ side: 556, shift: [0, 0] })
  })
  it("shifts the picture to the room's centre and fits its short side", () => {
    expect(framing(canvas, { l: 0, t: 156, r: 335, b: 556 })).toEqual({
      side: 335,
      shift: [-200, 78],
    })
  })
})
