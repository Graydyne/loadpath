import { describe, expect, it } from "vitest"
import { chordsOf, COMMAND_SPECS, matchShortcut } from "../src/lib/commands"
import { VIEW_KEY_CHORDS } from "../src/lib/navigation"
import { EVERYWHERE, type Where } from "../src/lib/shortcuts"
import { filterSheet, shortcutSheet } from "../src/lib/shortcut-sheet"
import { NAV_PRESET_IDS } from "../src/lib/navigation"

/*
 * Every command's key chords, by platform and host: written on the command (`shortcut`) and read
 * with `chordsOf`. SolidWorks is Windows-only, so its users press Ctrl+Y to redo and Ctrl+Shift+Z
 * for Previous View: off a Mac, Ctrl+Shift+Z must never redo a study change.
 */

const MAC_BROWSER: Where = { platform: "mac", host: "browser" }
const WIN_BROWSER: Where = { platform: "other", host: "browser" }
const WIN_DESKTOP: Where = { platform: "other", host: "desktop" }

const LETTER = /^[a-z]$/
const DIGIT = /^\d$/

/** The key event a chord's keys make (Option on a Mac changes `key`, not `code`). */
const press = (chord: string, typed?: string): KeyboardEvent => {
  const parts = chord.split("+")
  const k = parts.at(-1) ?? ""
  const code = LETTER.test(k) ? `Key${k.toUpperCase()}` : DIGIT.test(k) ? `Digit${k}` : k
  return {
    key: typed ?? k,
    code,
    metaKey: false,
    ctrlKey: parts.includes("mod"),
    shiftKey: parts.includes("shift"),
    altKey: parts.includes("alt"),
  } as KeyboardEvent
}

const label = (w: Where) => `${w.platform}, ${w.host}`

describe("the shortcut table", () => {
  for (const where of EVERYWHERE)
    it(`gives no two commands, or a command and a view key, the same chord (${label(where)})`, () => {
      const chords = [...COMMAND_SPECS.flatMap((c) => chordsOf(c, where)), ...VIEW_KEY_CHORDS]
      expect(chords.length).toBeGreaterThan(20)
      const twice = chords.filter((c, i) => chords.indexOf(c) !== i)
      expect(twice).toEqual([])
    })

  for (const where of EVERYWHERE)
    it(`runs each command from every chord it has (${label(where)})`, () => {
      for (const cmd of COMMAND_SPECS)
        for (const chord of chordsOf(cmd, where))
          expect(matchShortcut(press(chord), where)?.id, chord).toBe(cmd.id)
    })

  it("redoes with Ctrl+Y off a Mac; there Ctrl+Shift+Z is Previous View", () => {
    expect(matchShortcut(press("mod+y"), WIN_BROWSER)?.id).toBe("edit.redo")
    expect(matchShortcut(press("mod+shift+z"), WIN_BROWSER)?.id).toBe("view.previous")
  })

  it("redoes with ⇧⌘Z on a Mac, and goes to the previous view with ⌥⌘Z", () => {
    expect(matchShortcut(press("mod+shift+z"), MAC_BROWSER)?.id).toBe("edit.redo")
    expect(matchShortcut(press("mod+alt+z", "Ω"), MAC_BROWSER)?.id).toBe("view.previous")
  })

  it("keeps Ctrl+1 to Ctrl+8 for the desktop app, and the bare digits everywhere", () => {
    expect(matchShortcut(press("mod+1"), WIN_BROWSER)).toBeUndefined()
    expect(matchShortcut(press("mod+1"), WIN_DESKTOP)?.id).toBe("view.front")
    expect(matchShortcut(press("mod+8"), WIN_DESKTOP)?.id).toBe("view.normal")
    for (const where of EVERYWHERE) {
      expect(matchShortcut(press("1"), where)?.id).toBe("view.front")
      expect(matchShortcut(press("8"), where)?.id).toBe("view.normal")
    }
  })

  it("keeps undo, fit and save everywhere", () => {
    for (const where of EVERYWHERE) {
      expect(matchShortcut(press("mod+z"), where)?.id).toBe("edit.undo")
      expect(matchShortcut(press("f"), where)?.id).toBe("view.fit")
      expect(matchShortcut(press("mod+s"), where)?.id).toBe("study.save")
    }
  })
})

// Excalidraw's help dialog is written by hand and drifts from its actions; Penpot's is built from
// its shortcut registry and searches by name and by keys. The sheet is built from COMMAND_SPECS.
describe("the shortcut sheet", () => {
  for (const where of EVERYWHERE)
    it(`lists every command with a chord exactly once (${label(where)})`, () => {
      const rows = shortcutSheet(where, "middleRotate").flatMap((s) => s.rows)
      const withChords = COMMAND_SPECS.filter((c) => chordsOf(c, where).length > 0)
      for (const c of withChords)
        expect(
          rows.filter((r) => r.command === c.id),
          c.id,
        ).toHaveLength(1)
      // ...with every chord it has, and no command without one.
      for (const r of rows.filter((r) => r.command !== undefined)) {
        const cmd = COMMAND_SPECS.find((c) => c.id === r.command)
        if (cmd === undefined) throw new Error(`no command ${r.command}`)
        expect(
          r.ways.map((w) => w.keys.toSorted().join("+")),
          r.label,
        ).toEqual(chordsOf(cmd, where).map((c) => c.split("+").toSorted().join("+")))
      }
    })

  it("finds Undo by its keys and by its name", () => {
    const labels = (q: string) =>
      filterSheet(shortcutSheet(MAC_BROWSER, "middleRotate"), q, "mac").flatMap((s) =>
        s.rows.map((r) => r.label),
      )
    expect(labels("mod z")).toContain("Undo")
    expect(labels("cmd z")).toContain("Undo")
    expect(labels("⌘ z")).toContain("Undo")
    expect(labels("undo")).toContain("Undo")
    expect(labels("mod z")).not.toContain("Fit view")
    const windows = filterSheet(shortcutSheet(WIN_BROWSER, "middleRotate"), "ctrl z", "other")
    expect(windows.flatMap((s) => s.rows.map((r) => r.label))).toContain("Undo")
  })

  it("finds gestures by their keys: Shift+click adds to the selection", () => {
    const hits = filterSheet(shortcutSheet(WIN_BROWSER, "middleRotate"), "shift click", "other")
    expect(hits.flatMap((s) => s.rows.map((r) => r.label))).toContain("Add to the selection")
  })

  it("lists the chosen mouse preset's drags, and drops sections with no match", () => {
    for (const preset of NAV_PRESET_IDS) {
      const mouse = shortcutSheet(WIN_BROWSER, preset).find((s) => s.title.startsWith("Mouse"))
      expect(
        mouse?.rows.map((r) => r.label),
        preset,
      ).toContain("Rotate the view")
    }
    const none = filterSheet(shortcutSheet(WIN_BROWSER, "middleRotate"), "qqq", "other")
    expect(none).toEqual([])
  })

  it("opens with ?, whichever key makes it", () => {
    const q = { ...press("?"), shiftKey: true } as KeyboardEvent
    for (const where of EVERYWHERE) expect(matchShortcut(q, where)?.id).toBe("app.shortcuts")
  })
})
