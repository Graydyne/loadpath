import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { entries } from "../src/gallery/areas/verdict-run"

// UI audit #8, from the user's screenshot of the out-of-date card: "Last result: Fails: …" chained
// two colons in a long light-grey sentence. Every verdict card in the gallery (holds, fails, out of
// date, no criteria, refused …) leads with a short heading of at most one colon.
const cards = entries.filter((e) => e.component === "VerdictCard")

const heading = (html: string): string =>
  (/<h2[^>]*>([\s\S]*?)<\/h2>/.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "")

describe("the verdict card heading", () => {
  it("is in the gallery for every outcome and for an out-of-date run", () => {
    const states = cards.map((e) => e.state).join("\n")
    for (const s of ["holds", "fails", "stale", "unchecked", "refused"]) expect(states).toContain(s)
  })

  it.each(cards.map((e) => [e.state, e] as const))("%s: one short line", (_state, e) => {
    const h = heading(renderToStaticMarkup(createElement(TooltipProvider, null, e.render())))
    expect(h.length, h).toBeGreaterThan(0)
    expect(h.split(":").length - 1, h).toBeLessThanOrEqual(1)
    expect(h.length, h).toBeLessThanOrEqual(48)
    expect(h, h).not.toMatch(/^Last result/)
  })
})
