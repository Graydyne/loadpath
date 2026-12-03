import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

// Icons sit in menus, toolbars and the tree, where colour means status: pass, warn and fail
// belong to results (docs/DESIGN.md, "One colour accent per card at most, and only for fail").
describe("icons", () => {
  it("draw with ink, brand and convention tokens, never a status colour", () => {
    const src = readFileSync(new URL("../src/components/icons.tsx", import.meta.url), "utf8")
    expect(src.match(/var\(--(pass|warn|fail)[a-z-]*\)/g) ?? []).toEqual([])
  })
})
