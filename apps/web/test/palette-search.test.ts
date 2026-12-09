import { describe, expect, it } from "vitest"
import { COMMAND_SPECS } from "../src/lib/commands"
import { paletteScore, RECENT_GROUP, rankPalette, rememberRecent } from "../src/lib/palette-search"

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
    // Settings by its own name first, then the study's settings (Targets).
    expect(hits.slice(0, 2)).toEqual(["app.settings", "study.settings"])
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

// Excalidraw remembers the last commands and lists those that can run now above the rest, so the
// verb you used a minute ago (add force, rerun, show stress) is a keypress away.
describe("recent commands", () => {
  const recent = ["study.run", "load.force", "plot.stress", "view.fit", "edit.undo"]

  it("lead an empty query with up to three that can run now, newest first", () => {
    const groups = rankPalette("", COMMAND_SPECS, { recent, canRun: () => true })
    expect(groups[0]?.group).toBe(RECENT_GROUP)
    expect(groups[0]?.commands.map((c) => c.id)).toEqual(["study.run", "load.force", "plot.stress"])
  })

  it("drop the ones that cannot run now, or are not offered", () => {
    const offered = COMMAND_SPECS.filter((c) => c.id !== "load.force")
    const groups = rankPalette("", offered, {
      recent,
      canRun: (c) => c.id !== "plot.stress",
    })
    expect(groups[0]?.commands.map((c) => c.id)).toEqual(["study.run", "view.fit", "edit.undo"])
  })

  it("are left out of a typed query, and absent when there are none", () => {
    expect(rankPalette("run", COMMAND_SPECS, { recent, canRun: () => true })[0]?.group).not.toBe(
      RECENT_GROUP,
    )
    expect(rankPalette("", COMMAND_SPECS, { recent: [], canRun: () => true })[0]?.group).not.toBe(
      RECENT_GROUP,
    )
  })

  it("remember five, newest first, each once", () => {
    let r: readonly string[] = []
    for (const id of ["a", "b", "c", "d", "e", "f", "b"]) r = rememberRecent(r, id)
    expect(r).toEqual(["b", "f", "e", "d", "c"])
  })
})
