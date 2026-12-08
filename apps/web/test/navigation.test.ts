import { describe, expect, it } from "vitest"
import { MOUSE } from "three"
import {
  additive,
  DEFAULT_NAV_PRESET,
  NAV_PRESET_IDS,
  NAV_PRESETS,
  navMode,
  navPresetOf,
  orbitControlsAction,
  wheelPan,
  type HeldKeys,
  type NavButton,
  type NavMode,
  viewKeyAction,
  VIEW_KEYS,
  viewKeyChords,
} from "../src/lib/navigation"

/*
 * The view's mouse navigation follows a CAD program's preset, SolidWorks by default (its help:
 * middle drag rotates, Ctrl+middle pans, Shift+middle zooms). The first cut dropped the left-drag
 * orbit, and on a Mac trackpad, which has no middle button, the view could not be moved at all.
 */

const keys = (k: Partial<HeldKeys> = {}): HeldKeys => ({
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  ...k,
})

/** What OrbitControls does for a drag: what three.js does with the action we hand it. */
function orbitControlsDoes(button: NavButton, e: HeldKeys, preset = DEFAULT_NAV_PRESET) {
  const action = orbitControlsAction(navMode(NAV_PRESETS[preset], button, e), e)
  const swapped = e.ctrlKey || e.metaKey || e.shiftKey
  // three/examples OrbitControls.onMouseDown: a modifier swaps rotate and pan.
  if (action === MOUSE.DOLLY) return "zoom"
  if (action === MOUSE.ROTATE) return swapped ? "pan" : "orbit"
  if (action === MOUSE.PAN) return swapped ? "orbit" : "pan"
  return null
}

describe("the default preset, as in SolidWorks", () => {
  it("is the default", () => {
    expect(DEFAULT_NAV_PRESET).toBe("middleRotate")
  })

  it("rotates on middle drag, pans with Ctrl (Cmd), zooms with Shift", () => {
    expect(orbitControlsDoes("middle", keys())).toBe("orbit")
    expect(orbitControlsDoes("middle", keys({ ctrlKey: true }))).toBe("pan")
    expect(orbitControlsDoes("middle", keys({ metaKey: true }))).toBe("pan")
    expect(orbitControlsDoes("middle", keys({ shiftKey: true }))).toBe("zoom")
  })
})

describe("every pointer can rotate, pan and zoom, in every preset", () => {
  for (const id of NAV_PRESET_IDS) {
    it(`${id}: a three-button mouse (drags orbit and pan; the wheel zooms)`, () => {
      const modes = new Set<NavMode | null>(
        (["left", "middle", "right"] as const).flatMap((b) =>
          [keys(), keys({ shiftKey: true }), keys({ ctrlKey: true })].map((k) =>
            orbitControlsDoes(b, k, id),
          ),
        ),
      )
      for (const m of ["orbit", "pan"] as const) expect(modes.has(m), m).toBe(true)
    })

    it(`${id}: a one-button mouse or a trackpad click (left drag, wheel or two fingers zoom)`, () => {
      expect(orbitControlsDoes("left", keys(), id)).toBe("orbit")
      expect(orbitControlsDoes("left", keys({ shiftKey: true }), id)).toBe("pan")
      // Zoom is the wheel or two-finger scroll and the pinch, which OrbitControls takes whole.
      expect(NAV_PRESETS[id].wheelForwardZoomsOut).toBe(false)
    })
  }

  it("pans with Shift + two-finger scroll, either axis", () => {
    expect(wheelPan({ deltaX: 0, deltaY: 80, deltaMode: 0 }, 800)).toEqual({ x: 0, y: 0.1 })
    expect(wheelPan({ deltaX: 80, deltaY: 0, deltaMode: 0 }, 800)).toEqual({ x: 0.1, y: 0 })
    expect(wheelPan({ deltaX: 0, deltaY: 5, deltaMode: 1 }, 800).y).toBeCloseTo(0.1)
  })
})

describe("orbitControlsAction", () => {
  it("undoes OrbitControls' modifier swap, so the preset decides", () => {
    expect(orbitControlsAction("pan", keys({ ctrlKey: true }))).toBe(MOUSE.ROTATE)
    expect(orbitControlsAction("orbit", keys({ shiftKey: true }))).toBe(MOUSE.PAN)
    expect(orbitControlsAction("orbit", keys())).toBe(MOUSE.ROTATE)
    expect(orbitControlsAction(null, keys())).toBe(-1)
  })
})

const press = (key: string, k: Partial<HeldKeys & { altKey: boolean }> = {}) =>
  viewKeyAction({ ...keys(k), altKey: k.altKey ?? false, key })

describe("view keys (SolidWorks' Selected Keyboard Shortcuts)", () => {
  it("turn the view 15° a press, 90° with Shift, and pan with Ctrl or Cmd", () => {
    expect(press("ArrowLeft")).toEqual({ kind: "orbit", azimuthDeg: -15, polarDeg: 0 })
    expect(press("ArrowUp", { shiftKey: true })).toEqual({
      kind: "orbit",
      azimuthDeg: 0,
      polarDeg: -90,
    })
    expect(press("ArrowRight", { ctrlKey: true })).toEqual({ kind: "pan", x: 0.1, y: 0 })
    expect(press("ArrowRight", { metaKey: true })).toEqual({ kind: "pan", x: 0.1, y: 0 })
  })

  it("roll with Alt + left or right", () => {
    expect(press("ArrowLeft", { altKey: true })).toEqual({ kind: "roll", deg: 15 })
    expect(press("ArrowUp", { altKey: true })).toBeNull()
  })

  it("zoom out with Z and in with Shift+Z, but leave Ctrl+Z and Cmd+Z to undo", () => {
    const out = press("z")
    const zoomIn = press("Z", { shiftKey: true })
    expect(out?.kind === "zoom" && out.factor < 1).toBe(true)
    expect(zoomIn?.kind === "zoom" && zoomIn.factor > 1).toBe(true)
    expect(press("z", { ctrlKey: true })).toBeNull()
    expect(press("z", { metaKey: true })).toBeNull()
  })

  it("leave other keys alone", () => {
    expect(press("a")).toBeNull()
  })

  // The shortcut sheet lists VIEW_KEYS: each row's chords must do what the row says.
  it("do what the shortcut sheet's rows say", () => {
    const KEY: Record<string, string> = {
      arrowleft: "ArrowLeft",
      arrowright: "ArrowRight",
      arrowup: "ArrowUp",
      arrowdown: "ArrowDown",
      z: "z",
      space: " ",
    }
    for (const row of VIEW_KEYS)
      for (const chord of viewKeyChords(row)) {
        const parts = chord.split("+")
        const action = press(KEY[parts.at(-1) ?? ""] ?? "", {
          shiftKey: parts.includes("shift"),
          ctrlKey: parts.includes("mod"),
          altKey: parts.includes("alt"),
        })
        expect(action?.kind ?? "views", `${row.label}: ${chord}`).toBe(row.does)
      }
  })
})

// Ctrl+click replaced the selection on Windows: the part checked Shift or Meta (the Windows key).
describe("additive", () => {
  it("adds to the selection with Shift, Ctrl or Cmd, and only then", () => {
    expect(additive(keys({ shiftKey: true }))).toBe(true)
    expect(additive(keys({ ctrlKey: true }))).toBe(true)
    expect(additive(keys({ metaKey: true }))).toBe(true)
    expect(additive(keys())).toBe(false)
  })

  it("is the one check every click site uses: none reads Shift, Ctrl or Cmd itself", async () => {
    const { readdirSync, readFileSync } = await import("node:fs")
    const { join } = await import("node:path")
    const src = join(import.meta.dirname, "..", "src")
    const files = (readdirSync(src, { recursive: true }) as string[]).filter(
      (f) => /\.tsx?$/.test(f) && !f.includes("ui-store"),
    )
    const sites = files.filter((f) => /\btoggleFace\(/.test(readFileSync(join(src, f), "utf8")))
    expect(sites.length).toBeGreaterThan(0)
    for (const f of sites) {
      const text = readFileSync(join(src, f), "utf8")
      expect(text, f).toMatch(/\badditive\(e\)/)
      expect(text, f).not.toMatch(/\be\.(shiftKey|ctrlKey|metaKey)\b/)
    }
  })
})

describe("navPresetOf", () => {
  it("reads a stored preset, and falls back to the default for anything else", () => {
    expect(navPresetOf("middlePan")).toBe("middlePan")
    expect(navPresetOf("maya")).toBe("middleRotate")
    expect(navPresetOf(undefined)).toBe("middleRotate")
  })
})
