import { describe, expect, it } from "vitest"
import { GESTURES, wayText } from "../src/lib/gestures"
import {
  HINT_MAX_WIDTH,
  hintCovered,
  hintFor,
  hintText,
  type HintInput,
} from "../src/lib/mode-hints"
import { IDLE_MODE, type Mode } from "../src/state/editor"
import { NEW_PATCH } from "../src/lib/patch"

/*
 * Excalidraw's HintViewer: one priority-ordered function, the first match wins, at most two
 * phrases, nothing while a sidebar covers the canvas. Every key a hint names comes from the
 * GESTURES table, so renaming a key there changes the hint too.
 */

const editing: Mode = { kind: "editing", editor: { kind: "load", target: { new: "force" } } }
const input = (over: Partial<HintInput> = {}): HintInput => ({
  mode: IDLE_MODE,
  gesture: null,
  hasResult: true,
  ...over,
})

const ALL = {
  idle: input(),
  probing: input({ mode: { kind: "probing" } }),
  "probing without a result": input({ mode: { kind: "probing" }, hasResult: false }),
  editing: input({ mode: editing }),
  "editing a study setting": input({ mode: { kind: "editing", editor: { kind: "mesh" } } }),
  "picking a direction": input({
    mode: { ...editing, reference: { by: "normal", tokens: [], picking: true } },
  }),
  "picking a patch centre": input({
    mode: {
      ...editing,
      patch: NEW_PATCH,
    },
  }),
  scrubbing: input({ mode: editing, gesture: "scrubbing" }),
} satisfies Record<string, HintInput>

/** The hint's sentence; a test that expects one fails on none. */
const said = (s: HintInput, platform: "mac" | "other" = "other") => {
  const h = hintFor(s)
  if (h === null) throw new Error("expected a hint")
  return hintText(h, platform)
}

describe("hintFor", () => {
  it("says at most two phrases in every mode and gesture", () => {
    for (const [name, s] of Object.entries(ALL)) {
      const h = hintFor(s)
      if (h !== null) expect(h.length, name).toBeLessThanOrEqual(2)
    }
  })

  it("says nothing when nothing applies", () => {
    expect(hintFor(ALL.idle)).toBeNull()
    expect(hintFor(ALL["probing without a result"])).toBeNull()
    expect(hintFor(ALL["editing a study setting"])).toBeNull()
  })

  it("puts the gesture in progress first", () => {
    const text = said(ALL.scrubbing, "other")
    expect(text).toBe(
      `${wayText(GESTURES.scrubFaster.ways[0], "other")} for steps 10 times larger, ${wayText(GESTURES.scrubFiner.ways[0], "other")} for 10 times finer`,
    )
  })

  it("names keys as the shortcut sheet does", () => {
    expect(said(ALL.probing, "other")).toBe("Click the part to probe, Esc to stop")
    expect(said(ALL.probing, "mac")).toBe("Click the part to probe, Esc to stop")
    expect(said(ALL.editing, "other")).toBe("Click faces to add or remove them, Esc to cancel")
    expect(said(ALL["picking a direction"], "other")).toBe("Click a face or edge for the direction")
  })
})

describe("hintCovered", () => {
  const size = { width: 1200, height: 800 }
  it("hides the line when the right dock reaches under it", () => {
    expect(hintCovered(size, null)).toBe(false)
    expect(hintCovered({ width: 2000, height: 800 }, "editor")).toBe(false)
    expect(hintCovered({ width: HINT_MAX_WIDTH + 200, height: 800 }, "editor")).toBe(true)
  })

  it("hides the line on a canvas too narrow for the docks side by side", () => {
    expect(hintCovered({ width: 440, height: 800 }, null)).toBe(true)
  })
})
