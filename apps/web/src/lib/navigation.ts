import { MOUSE } from "three"

/*
 * Mouse navigation presets: which drag orbits, pans or zooms, after the CAD programs people come
 * from. Modelled on SolidCraft's presets (a list of bindings, most specific first) and checked
 * against each program's own help; SolidWorks is the default.
 *
 * SolidWorks (help.solidworks.com 2024, "Middle Mouse Button Functions", "Rotate View",
 * "Zoom to Fit", "Selected Keyboard Shortcuts"): middle drag rotates, Ctrl+middle pans,
 * Shift+middle zooms, the wheel zooms toward the pointer, F zooms to fit, the arrow keys rotate
 * (Shift: 90°), Ctrl+arrows pan, Space opens view orientation. Loadpath adds a left drag that
 * orbits (Shift: pans) in every preset, so a trackpad or one-button mouse can always move the view.
 */

export type NavMode = "orbit" | "pan" | "zoom"
export type NavButton = "left" | "middle" | "right"

/** Keys a binding needs held; others may be held too. `mod` is Ctrl, or Cmd on a Mac. */
export interface NavKeys {
  readonly shift?: true
  readonly mod?: true
}

export interface NavBinding {
  readonly button: NavButton
  readonly keys: NavKeys
  readonly mode: NavMode
}

export const NAV_PRESET_IDS = ["middleRotate", "middlePan", "rightRotate"] as const
export type NavPresetId = (typeof NAV_PRESET_IDS)[number]

export interface NavPreset {
  readonly id: NavPresetId
  /** What the preset does, in a few words (no product names: docs/CLEAN-ROOM.md). */
  readonly label: string
  /** What the mouse does, in a sentence. */
  readonly help: string
  /** Most specific first: the first binding whose button is pressed with all its keys held wins. */
  readonly bindings: readonly NavBinding[]
  /** Spinning the wheel forward zooms out, not in. Pinching always zooms naturally. */
  readonly wheelForwardZoomsOut: boolean
}

const SHIFT: NavKeys = { shift: true }
const MOD: NavKeys = { mod: true }
const SHIFT_MOD: NavKeys = { shift: true, mod: true }
const NONE: NavKeys = {}
const bind = (button: NavButton, keys: NavKeys, mode: NavMode): NavBinding => ({
  button,
  keys,
  mode,
})

/**
 * Every pointer can move the view, whatever the preset: a left drag orbits and Shift + left drag
 * pans, so a trackpad or a one-button mouse is never stuck. A click without a drag still selects
 * (the part ignores a click that moved), so selection, probing and the agent cursor keep working.
 */
const ANY_POINTER: readonly NavBinding[] = [bind("left", SHIFT, "pan"), bind("left", NONE, "orbit")]

export const NAV_PRESETS: Record<NavPresetId, NavPreset> = {
  // As in SolidWorks.
  middleRotate: {
    id: "middleRotate",
    label: "Middle drag rotates",
    help: "Middle drag rotates, Ctrl+middle pans, Shift+middle zooms; left drag also rotates, Shift+left pans; the wheel zooms at the pointer",
    bindings: [
      bind("middle", MOD, "pan"),
      bind("middle", SHIFT, "zoom"),
      bind("middle", NONE, "orbit"),
      // The right button is left to the context menu, as in SolidWorks.
      ...ANY_POINTER,
    ],
    // SolidWorks' help does not say which way the wheel zooms by default; forward zooms in, as
    // a Mac trackpad's two-finger scroll does everywhere else.
    wheelForwardZoomsOut: false,
  },
  // As in Fusion.
  middlePan: {
    id: "middlePan",
    label: "Middle drag pans",
    help: "Middle drag pans, Shift+middle orbits, Ctrl+Shift+middle zooms, right or left drag orbits, Shift+left pans",
    bindings: [
      bind("middle", SHIFT_MOD, "zoom"),
      bind("middle", SHIFT, "orbit"),
      bind("middle", NONE, "pan"),
      bind("right", NONE, "orbit"),
      ...ANY_POINTER,
    ],
    wheelForwardZoomsOut: false,
  },
  // As in Onshape.
  rightRotate: {
    id: "rightRotate",
    label: "Right drag rotates",
    help: "Right or left drag orbits, Ctrl+right, Shift+left or middle drag pans; the wheel zooms at the pointer",
    bindings: [
      bind("right", MOD, "pan"),
      bind("right", NONE, "orbit"),
      bind("middle", NONE, "pan"),
      ...ANY_POINTER,
    ],
    wheelForwardZoomsOut: false,
  },
}

export const DEFAULT_NAV_PRESET: NavPresetId = "middleRotate"

/** A stored or typed preset id, parsed: anything unknown is the default. */
export const navPresetOf = (id: unknown): NavPresetId =>
  NAV_PRESET_IDS.find((p) => p === id) ?? DEFAULT_NAV_PRESET

export interface HeldKeys {
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

/**
 * Whether a click adds to the selection instead of replacing it: Shift, Ctrl (SolidWorks, Windows)
 * or Cmd (Mac). The one check every click site uses.
 */
export const additive = (e: HeldKeys): boolean =>
  ADDITIVE_KEYS.some((k) => (k === "shift" ? e.shiftKey : e.ctrlKey || e.metaKey))

/** The keys that make a click add to the selection, in chord spelling (the shortcut sheet's). */
export const ADDITIVE_KEYS = ["shift", "mod"] as const

const held = (keys: NavKeys, e: HeldKeys) =>
  (!keys.shift || e.shiftKey) && (!keys.mod || e.ctrlKey || e.metaKey)

/** What dragging `button` with these keys held does in the preset; null: nothing (a click). */
export function navMode(preset: NavPreset, button: NavButton, e: HeldKeys): NavMode | null {
  return preset.bindings.find((b) => b.button === button && held(b.keys, e))?.mode ?? null
}

/** The button of a pointer event (`PointerEvent.button`), if it is one presets bind. */
export const navButton = (button: number): NavButton | null =>
  button === 0 ? "left" : button === 1 ? "middle" : button === 2 ? "right" : null

/** Disables a button in OrbitControls' `mouseButtons`. */
const NO_ACTION = -1 as MOUSE

/**
 * The OrbitControls action that performs `mode` for a press with these keys. OrbitControls swaps
 * rotate and pan whenever Ctrl, Cmd or Shift is held, so for such a press the swap is undone here:
 * the preset, not three.js, decides what a modifier does.
 */
export function orbitControlsAction(mode: NavMode | null, e: HeldKeys): MOUSE {
  if (mode === null) return NO_ACTION
  if (mode === "zoom") return MOUSE.DOLLY
  const swapped = e.ctrlKey || e.metaKey || e.shiftKey
  if (mode === "orbit") return swapped ? MOUSE.PAN : MOUSE.ROTATE
  return swapped ? MOUSE.ROTATE : MOUSE.PAN
}

/** The arrow keys turn the view this far (SolidWorks' View option; its default), Shift 90°. */
export const ARROW_STEP_DEG = 15
export const ARROW_SHIFT_STEP_DEG = 90

/**
 * What a view key does: turn the view (degrees), pan it (a fraction of the view, x right, y down),
 * roll it in the view plane (degrees, counter-clockwise) or zoom it (a factor, above 1 is in).
 */
export type ViewKeyAction =
  | { readonly kind: "orbit"; readonly azimuthDeg: number; readonly polarDeg: number }
  | { readonly kind: "pan"; readonly x: number; readonly y: number }
  | { readonly kind: "roll"; readonly deg: number }
  | { readonly kind: "zoom"; readonly factor: number }

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** Pans by this fraction of the view per Ctrl+arrow press. */
const ARROW_PAN = 0.1

/** Z zooms out and Shift+Z in by this factor (SolidWorks' keys). */
const KEY_ZOOM = 1.25

/**
 * The view change for a key press (SolidWorks' "Selected Keyboard Shortcuts"): arrows turn the
 * view, Shift+arrows by 90°, Ctrl+arrows pan, Alt+left/right roll, Z zooms out and Shift+Z in.
 * Null for any other key, and for Z with Ctrl or Cmd (undo).
 */
export function viewKeyAction(
  e: HeldKeys & { readonly key: string; readonly altKey: boolean },
): ViewKeyAction | null {
  if (e.key.toLowerCase() === "z" && !e.ctrlKey && !e.metaKey && !e.altKey)
    return { kind: "zoom", factor: e.shiftKey ? KEY_ZOOM : 1 / KEY_ZOOM }
  const dir = ARROWS[e.key]
  if (dir === undefined) return null
  const [dx, dy] = dir
  if (e.altKey) return dx === 0 ? null : { kind: "roll", deg: -dx * ARROW_STEP_DEG }
  if (e.ctrlKey || e.metaKey) return { kind: "pan", x: dx * ARROW_PAN, y: dy * ARROW_PAN }
  const step = e.shiftKey ? ARROW_SHIFT_STEP_DEG : ARROW_STEP_DEG
  return { kind: "orbit", azimuthDeg: dx * step, polarDeg: dy * step }
}

/**
 * The view keys and Space, as the shortcut sheet lists them: modifiers held and a key, where
 * `arrows` stands for the four arrow keys and `leftright` for ← and →. `test/navigation.test.ts`
 * checks each against `viewKeyAction`, so the sheet says what the keys do.
 */
export interface ViewKey {
  readonly label: string
  readonly mods: readonly ("shift" | "mod" | "alt")[]
  readonly key: "arrows" | "leftright" | "z" | "space"
  /** What `viewKeyAction` answers for it; Space opens the views menu instead. */
  readonly does: ViewKeyAction["kind"] | "views"
}

export const VIEW_KEYS: readonly ViewKey[] = [
  { label: `Turn the view ${ARROW_STEP_DEG}°`, mods: [], key: "arrows", does: "orbit" },
  {
    label: `Turn the view ${ARROW_SHIFT_STEP_DEG}°`,
    mods: ["shift"],
    key: "arrows",
    does: "orbit",
  },
  { label: "Pan the view", mods: ["mod"], key: "arrows", does: "pan" },
  { label: "Roll the view", mods: ["alt"], key: "leftright", does: "roll" },
  { label: "Zoom out", mods: [], key: "z", does: "zoom" },
  { label: "Zoom in", mods: ["shift"], key: "z", does: "zoom" },
  { label: "Standard views", mods: [], key: "space", does: "views" },
]

const KEY_SET: Record<ViewKey["key"], readonly string[]> = {
  arrows: Object.keys(ARROWS).map((k) => k.toLowerCase()),
  leftright: ["arrowleft", "arrowright"],
  z: ["z"],
  space: ["space"],
}

/** A view key's chords in the command table's spelling (lib/shortcuts.ts): one per key it stands for. */
export const viewKeyChords = (v: ViewKey): readonly string[] =>
  KEY_SET[v.key].map((k) => [...v.mods, k].join("+"))

/** The chords the view keys and Space take, in the command table's spelling (lib/shortcuts.ts). */
export const VIEW_KEY_CHORDS: readonly string[] = VIEW_KEYS.flatMap(viewKeyChords)

/** Two middle clicks this close together (ms) are a double-click: zoom to fit. */
export const MIDDLE_DOUBLE_CLICK_MS = 400

/**
 * Shift + scroll pans: the scroll's pixels as a fraction of the view's height, in the arrow keys'
 * pan units (x right, y down). Browsers turn a mouse wheel's Shift scroll into a sideways one, so
 * either axis moves the view.
 */
export function wheelPan(
  e: { readonly deltaX: number; readonly deltaY: number; readonly deltaMode: number },
  viewHeightPx: number,
): { readonly x: number; readonly y: number } {
  // deltaMode 1 counts lines, 2 pages; a line is about 16 px.
  const px = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewHeightPx : 1
  const h = Math.max(viewHeightPx, 1)
  return { x: (e.deltaX * px) / h, y: (e.deltaY * px) / h }
}
