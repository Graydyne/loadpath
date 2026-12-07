import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { RUN_STAGES } from "@loadpath/contracts"
import { RunStages } from "@/components/ui/run-stages"

// One family of loading indicators (docs/DESIGN.md "Loading indicators come from loading.dev"):
// loading-dev is imported only by the components in components/ui (Spinner, RunStages), and
// nothing spins on its own (`animate-spin`, lucide's loader icons) beside them.
const SRC = join(import.meta.dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

export const strayIndicatorsIn = (src: string): string[] =>
  [
    ...src.matchAll(
      /from\s+["']loading-dev(?:\/[^"']*)?["']|\banimate-spin\b|name=["']loader(?:-circle|-pinwheel)?["']|<Loader\w*\b/g,
    ),
  ].map((m) => m[0])

describe("loading indicators", () => {
  it("are caught when written outside the ui components", () => {
    expect(strayIndicatorsIn('import { Ring } from "loading-dev"')).toHaveLength(1)
    expect(
      strayIndicatorsIn('<Icon name="loader-circle" className="animate-spin" />'),
    ).toHaveLength(2)
    expect(strayIndicatorsIn("<Loader2 />")).toHaveLength(1)
    expect(strayIndicatorsIn('<Spinner label="Opening" />')).toHaveLength(0)
  })

  it("come only from components/ui (Spinner and RunStages)", () => {
    const hits = files(SRC)
      .filter((f) => !f.includes("/components/ui/spinner.tsx"))
      .filter((f) => !f.includes("/components/ui/run-stages.tsx"))
      .filter((f) => !f.includes("/components/icon/"))
      .flatMap((f) =>
        strayIndicatorsIn(readFileSync(f, "utf8")).map((h) => `${relative(SRC, f)}: ${h}`),
      )
    expect(hits).toEqual([])
  })
})

const segments = (html: string) => html.match(/class="ld-steps-segment"/g)?.length ?? 0

describe("RunStages", () => {
  it("has one segment per run stage (loading-dev Steps draws four)", () => {
    for (const stage of RUN_STAGES) {
      expect(segments(renderToStaticMarkup(createElement(RunStages, { stage })))).toBe(
        RUN_STAGES.length,
      )
    }
  })

  it("says which stage the run is in", () => {
    RUN_STAGES.forEach((stage, i) => {
      const html = renderToStaticMarkup(createElement(RunStages, { stage }))
      expect(html).toContain(`data-at="${i}"`)
      expect(html).toContain(`aria-label="Stage ${i + 1} of ${RUN_STAGES.length}"`)
    })
  })
})
