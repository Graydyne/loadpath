import { describe, expect, it } from "vitest"
import { centredScrollTop, revealBehavior } from "../src/lib/reveal"

// Nothing in the tree called scrollIntoView, so a row an agent selected could sit out of view in a
// long study. Penpot's rule: smooth if near, instant if far, to the middle.
describe("revealBehavior", () => {
  const view = { top: 100, bottom: 400 }
  it("leaves a row that is whole in view alone", () => {
    expect(revealBehavior(view, { top: 120, bottom: 148 })).toBeNull()
  })
  it("scrolls smoothly to a near row, and jumps to a far one", () => {
    expect(revealBehavior(view, { top: 390, bottom: 418 })).toBe("smooth")
    expect(revealBehavior(view, { top: 80, bottom: 108 })).toBe("smooth")
    expect(revealBehavior(view, { top: 900, bottom: 928 })).toBe("instant")
    expect(revealBehavior(view, { top: -500, bottom: -472 })).toBe("instant")
  })
  it("centres the row", () => {
    // Row 486 px below the view's top: it lands 136 px down, the middle of a 300 px view.
    expect(centredScrollTop(view, { top: 586, bottom: 614 }, 50)).toBe(50 + 486 - 136)
  })
})
