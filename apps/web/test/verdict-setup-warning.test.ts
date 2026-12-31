import type { Problem } from "@loadpath/contracts"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import { checksWith, criteriaOf, snapshotFixture, summaryFixture } from "../src/gallery/fixtures"

/*
 * "Holds: safety factor 132" on the wrong face reads as good news. The setup warning that explains
 * it stands beside the verdict, not only in the details a person may never open.
 */

const WARNING =
  "Force-1 on the top of the wall points straight at the lower hole, which Fixed-1 holds: the load runs through the part between them into the support, so little of the part carries it."
const OTHER = "The block and the wall touch, so they were solved as glued together."

const problem: Problem = {
  code: "LoadIntoSupport",
  severity: "warning",
  message: WARNING,
  fix: "Move it with item.update.",
  items: [],
  faces: [],
}

const card = (open: boolean, problems: readonly Problem[]): string => {
  const summary = summaryFixture({
    criteria: criteriaOf(2),
    vonMises: 2,
    displacement: 0.01,
    checks: checksWith(),
  })
  const snap = snapshotFixture({
    results: { ...summary, verdict: { ...summary.verdict, notes: [WARNING, OTHER] } },
  })
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(VerdictPanel, {
        snap: { ...snap, problems },
        open,
        onOpenChange: () => undefined,
        canFillet: false,
      }),
    ),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
}
const times = (text: string, words: string) => text.split(words).length - 1

describe("a setup warning that still stands after the run", () => {
  it("is beside the verdict once, with the card folded or open", () => {
    for (const open of [false, true]) expect(times(card(open, [problem]), WARNING)).toBe(1)
    expect(card(false, [problem])).toContain("Holds")
  })

  it("leaves other notes in the details", () => {
    expect(times(card(false, [problem]), OTHER)).toBe(0)
    expect(times(card(true, [problem]), OTHER)).toBe(1)
  })

  it("stays with the run it was about, in the details, once the setup has changed", () => {
    expect(times(card(false, []), WARNING)).toBe(0)
    expect(times(card(true, []), WARNING)).toBe(1)
  })
})
