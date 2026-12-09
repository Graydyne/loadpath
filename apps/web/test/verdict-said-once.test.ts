import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import {
  SPOTS,
  checksWith,
  criteriaOf,
  singularityWarn,
  snapshotFixture,
  summaryFixture,
} from "../src/gallery/fixtures"

/*
 * The founder's "trusted with caveats" card said its one excluded peak three times: a check row,
 * that row's text, and a section of its own. The card says it once ("Left out: …"), folded or
 * open, and the numbers wait behind "Why".
 */

const ONE_SPOT = SPOTS.slice(1, 2)

const caveat = () =>
  snapshotFixture({
    results: summaryFixture({
      criteria: criteriaOf(2),
      vonMises: 110,
      displacement: 0.06,
      singularities: ONE_SPOT,
      checks: checksWith(singularityWarn(ONE_SPOT)),
    }),
  })

const text = (open: boolean): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(VerdictPanel, {
        snap: caveat(),
        open,
        onOpenChange: () => undefined,
        canFillet: false,
      }),
    ),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

/** Every way the card has had of naming a left-out peak. */
const MENTIONS = /left out|singularit|sharp edge|not real/gi

describe("a peak left out of the verdict", () => {
  it.each([
    ["folded", false],
    ["open", true],
  ])("is said exactly once with the card %s", (_state, open) => {
    const t = text(open)
    expect(t.match(MENTIONS), t).toHaveLength(1)
    expect(t).toContain("Left out: the edge of the fixed support on the left hole in the base")
    // The numbers are behind "Why".
    expect(t).not.toContain("117.1")
  })
})
