import { describe, expect, it } from "vitest"
import { ticksThatFit, TICK_GAP_PX } from "../src/lib/legend-ticks"

// Coordinator review: at 800px tall the bar was squeezed to ~96px with all 11 tick labels nearly
// touching. The tick count follows the bar's height; min and max always stay.
const eleven = Array.from({ length: 11 }, (_, i) => ({ t: i / 10, label: String(i * 10) }))

describe("ticksThatFit", () => {
  it("keeps all ticks on a tall bar", () => {
    expect(ticksThatFit(eleven, 220)).toHaveLength(11)
  })

  it("thins to min, max and four between on a short bar", () => {
    expect(ticksThatFit(eleven, 96).map((t) => t.label)).toEqual([
      "0",
      "20",
      "40",
      "60",
      "80",
      "100",
    ])
  })

  it("keeps labels at least a caption line apart at any height, min and max included", () => {
    for (let h = 40; h <= 400; h += 7) {
      const kept = ticksThatFit(eleven, h)
      expect(kept[0]?.label).toBe("0")
      expect(kept.at(-1)?.label).toBe("100")
      if (kept.length > 2) expect(h / (kept.length - 1)).toBeGreaterThanOrEqual(TICK_GAP_PX)
    }
  })
})
