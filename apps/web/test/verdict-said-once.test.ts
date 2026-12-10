import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { singularName } from "@loadpath/contracts"
import { plotModel } from "@loadpath/viewport"
import { TooltipProvider } from "@/components/ui/tooltip"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import {
  SPOTS,
  type Spot,
  checksWith,
  criteriaOf,
  singularityWarn,
  snapshotFixture,
  summaryFixture,
} from "../src/gallery/fixtures"
import { calloutLine, singularCallouts } from "../src/lib/probe"

/*
 * The founder's "trusted with caveats" card said its one excluded peak three times: a check row,
 * that row's text, and a section of its own. The card says it once ("Left out: …"), folded or
 * open, and the numbers wait behind "Why".
 */

const ONE_SPOT = SPOTS.slice(1, 2)

const caveat = (spots: readonly Spot[] = ONE_SPOT) =>
  snapshotFixture({
    results: summaryFixture({
      criteria: criteriaOf(2),
      vonMises: 110,
      displacement: 0.06,
      singularities: spots,
      checks: checksWith(singularityWarn(spots)),
    }),
  })

const text = (open: boolean, spots?: readonly Spot[], why = false): string =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(VerdictPanel, {
        snap: caveat(spots),
        open,
        onOpenChange: () => undefined,
        canFillet: false,
        spotsOpen: why,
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

// caveat-collapsed.png: the callout said "Sharp corner, excluded: 62.62 → 90.33 MPa", the legend
// "Hatched: sharp corner, 90.89 excluded" (the hatched vertices' own max) and the card "the edge of
// the fixed support on the −X end". One record, one name, one number.
describe("an excluded spot on the part, in the legend and in the card", () => {
  const spot: Spot = {
    at: [0, 40, 6.5],
    name: "the edge of the fixed support",
    region: "the edge of the fixed support on the −X end of the plate",
    growthPct: 44.3,
    stress: { first: 62.62, refined: 90.33 },
    why: "The peak sits where the fixed support's rigid hold meets the free surface.",
    advice: "Hold the clamped mating face instead.",
  }

  it("has the same name and value on every surface", () => {
    const mesh = {
      key: "r1",
      positions: Float32Array.of(0, 40, 6.5),
      displacement: Float32Array.of(0, 0, 0),
    }
    const callout = calloutLine(singularCallouts([spot], mesh)[0] ?? { label: "", text: "" })
    // The hatched vertex's own value is higher than the record's: the legend must not use it.
    const legend = plotModel({
      field: "vonMises",
      values: Float32Array.of(50, 90.89),
      positions: Float32Array.of(10, 40, 6.5, 0, 40, 6.5),
      trusted: Uint8Array.of(1, 0),
      singularities: [{ at: spot.at, name: singularName(spot), stress: spot.stress }],
      yieldStrength: 241.3,
      targetSafetyFactor: 2,
      extremes: [],
      deformation: null,
    }).notes.find((n) => n.mark === "hatch")?.text
    const card = text(false, [spot], true)

    for (const [surface, said] of [
      ["callout", callout],
      ["legend", legend ?? ""],
      ["card", card],
    ] as const) {
      expect(said.toLowerCase(), surface).toContain("the edge of the fixed support")
      expect(said, surface).toContain("90.33 MPa")
      expect(said, surface).not.toContain("90.89")
      expect(said.toLowerCase(), surface).not.toContain("sharp corner")
    }
  })
})
