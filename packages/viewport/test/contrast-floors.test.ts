import { describe, expect, it } from "vitest"
import { contrast, VIEWPORT_TOKENS } from "../src"

/*
 * DESIGN.md Visual language, "Viewport": the grid is drawn as strongly as SolidCraft's, and every
 * mark stands off the background, in both themes and at both ends of the background gradient.
 * The view cube went nearly invisible when the dark background moved to slate, because its colour
 * had been picked against the old one; these floors make any background change re-check them all.
 */

/** Marks drawn straight on the viewport background: supports, loads, selection, agent, fail, triad. */
const MARKS = [
  "selected",
  "agent",
  "fixture",
  "load",
  "thermal",
  "fail",
  "axisX",
  "axisY",
  "axisZ",
] as const

const GRID_MINOR = 1.2
const GRID_MAJOR = 1.5
const MARK = 3

describe.each(["dark", "light"] as const)("the %s viewport", (theme) => {
  const t = VIEWPORT_TOKENS[theme]
  describe.each([
    ["top", t.top],
    ["bottom", t.bottom],
  ] as const)("against its %s (%s)", (_, bg) => {
    it(`shows the minor grid (${GRID_MINOR}:1) and the major grid (${GRID_MAJOR}:1)`, () => {
      expect(contrast(t.grid, bg), "grid").toBeGreaterThanOrEqual(GRID_MINOR)
      expect(contrast(t.gridMajor, bg), "gridMajor").toBeGreaterThanOrEqual(GRID_MAJOR)
    })

    it.each(MARKS)(`shows %s at ${MARK}:1`, (mark) => {
      expect(contrast(t[mark], bg)).toBeGreaterThanOrEqual(MARK)
    })
  })
})
