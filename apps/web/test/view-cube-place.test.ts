import { describe, expect, it } from "vitest"
import {
  COMMAND_BAR_HEIGHT,
  DOCK_INSET,
  RIGHT_PANEL_WIDTH,
  VIEW_CUBE_HALF,
  VIEW_CUBE_MARGIN,
} from "../src/lib/panels"

// Coordinator review: the cube's top was cut off and it sat in the command bar's row. Its box
// (centre ± half, in canvas px from the top-right corner) must sit below the bar row, inside the
// canvas and left of the right dock, at every width.
describe("the view cube's place", () => {
  const [right, top] = VIEW_CUBE_MARGIN
  it("sits below the command bar's row, whole", () => {
    expect(top - VIEW_CUBE_HALF).toBeGreaterThanOrEqual(
      DOCK_INSET + COMMAND_BAR_HEIGHT + DOCK_INSET,
    )
  })
  it("stays left of the right dock", () => {
    expect(right - VIEW_CUBE_HALF).toBeGreaterThanOrEqual(
      DOCK_INSET + RIGHT_PANEL_WIDTH + DOCK_INSET,
    )
  })
})
