import { describe, expect, it } from "vitest"
import { COMMAND_SPECS } from "../src/lib/commands"
import { paletteScore, rankPalette } from "../src/lib/palette-search"

// Audit #23: "res" ranked Material, Targets and Open STEP above anything about results, and
// "setting" returned Targets, Roller/Slider, Mesh and Turbo: cmdk's fuzzy subsequence match over
// labels and command ids. The palette matches word starts, in the label first.

/** Command ids for a query, top to bottom, exactly as the palette lists them. */
const ranked = (query: string) =>
  rankPalette(query, COMMAND_SPECS).flatMap((g) => g.commands.map((c) => c.id))

describe("palette search", () => {
  it("ranks result commands first for 'res'", () => {
    const top = ranked("res").slice(0, 5)
    expect(top.length).toBe(5)
    for (const id of top)
      expect(COMMAND_SPECS.find((c) => c.id === id)?.tab, `${id} in ${top.join(", ")}`).toBe(
        "results",
      )
  })

  it("matches word starts only, never a scattered subsequence or a command id", () => {
    const hits = ranked("setting")
    expect(hits[0]).toBe("study.settings")
    expect(hits).not.toContain("fixture.sliding")
    expect(hits).not.toContain("results.turbo")
    // "mesh.settings" is an id, not words a person sees.
    expect(paletteScore("mesh.settings", { label: "Mesh", words: [] })).toBe(0)
  })

  it("puts a label match above a keyword match, and needs every word", () => {
    expect(ranked("run")[0]).toBe("study.run")
    expect(ranked("fix geo")[0]).toBe("fixture.fixed")
    expect(ranked("stress xyz")).toEqual([])
  })

  it("keeps every command when nothing is typed", () => {
    expect(ranked("")).toHaveLength(COMMAND_SPECS.length)
  })
})
