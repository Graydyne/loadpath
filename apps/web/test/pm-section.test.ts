import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// shadcn's FieldLegend sets its size with `data-[variant=legend]:text-base`. A plain `text-[…]`
// override loses to that attribute selector, so PropertiesPanel section headings rendered 16px
// over a 14px title. Overrides must use the same variant prefix.
const pm = readFileSync(
  new URL("../src/components/inspector/PropertiesPanel.tsx", import.meta.url),
  "utf8",
)

describe("PropertiesPanel section heading", () => {
  it("overrides the FieldLegend size at the variant's specificity", () => {
    const legends = [...pm.matchAll(/<FieldLegend[^>]*className="([^"]*)"/g)].map((m) => m[1])
    expect(legends.length).toBeGreaterThan(0)
    for (const cls of legends) {
      expect(cls).toMatch(/data-\[variant=legend\]:text-/)
      expect(cls).not.toMatch(/(^|\s)text-\[/)
    }
  })
})
