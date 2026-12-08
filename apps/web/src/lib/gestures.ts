import { RENAME_KEYS, TREE_KEYS, type TreeKeyVerb } from "../components/tree/tree-keys"
import {
  ADDITIVE_KEYS,
  NAV_PRESETS,
  type NavBinding,
  type NavMode,
  type NavPresetId,
} from "./navigation"
import { SCRUB_FACTOR } from "./scrub"
import { keyLabel, type Platform, PLATFORM } from "./shortcuts"

/*
 * What a person does with the mouse and keys that is not a command: the rows of the shortcut
 * sheet below the commands, and the words of the hint line (lib/mode-hints.ts). Each row reads
 * its keys from the table the code that handles them reads (tree-keys, scrub, navigation), so the
 * sheet cannot list a key the app ignores.
 */

/** What the pointer does, in the words the sheet shows. */
export type PointerAct =
  | "click"
  | "click again"
  | "right click"
  | "left drag"
  | "middle drag"
  | "right drag"
  | "wheel"
  | "middle double-click"
  | "drag the handle"

/** One way to make a gesture: keys held (chord parts, lib/shortcuts spelling), then the pointer. */
export interface Way {
  readonly keys: readonly string[]
  readonly pointer?: PointerAct
}

export interface Gesture {
  readonly label: string
  /** Alternatives, any of which works ("Delete or Backspace"). */
  readonly ways: readonly [Way, ...Way[]]
}

const key = (...keys: string[]): Way => ({ keys })
/** A list the tables above always fill, typed as never empty. */
const some = (ways: readonly Way[]): [Way, ...Way[]] => {
  const [first, ...rest] = ways
  if (first === undefined) throw new Error("A gesture needs a way to make it.")
  return [first, ...rest]
}
const treeWay = (verb: TreeKeyVerb) => some(TREE_KEYS[verb].map((k) => key(k.toLowerCase())))

/** The gestures with a fixed meaning, by what the hint line and the sheet call them. */
export const GESTURES = {
  escape: { label: "Close the panel or stop probing", ways: [key("escape")] },
  addToSelection: {
    label: "Add to the selection",
    ways: some(ADDITIVE_KEYS.map((k): Way => ({ keys: [k], pointer: "click" }))),
  },
  selectBehind: { label: "Select the face behind", ways: [{ keys: [], pointer: "click again" }] },
  faceMenu: { label: "Menu for the faces", ways: [{ keys: [], pointer: "right click" }] },
  treeUpDown: { label: "Move up or down", ways: [...treeWay("previous"), ...treeWay("next")] },
  treeEnds: { label: "First or last row", ways: [...treeWay("first"), ...treeWay("last")] },
  treeOpen: { label: "Open a folder, or go into it", ways: treeWay("open") },
  treeClose: { label: "Close a folder, or go to its parent", ways: treeWay("close") },
  treeEdit: { label: "Edit the row", ways: treeWay("edit") },
  treeRename: { label: "Rename the row", ways: treeWay("rename") },
  treeDelete: { label: "Delete the row", ways: treeWay("delete") },
  renameKeep: { label: "Keep the new name", ways: [key(RENAME_KEYS.commit.toLowerCase())] },
  renameCancel: { label: "Keep the old name", ways: [key(RENAME_KEYS.cancel.toLowerCase())] },
  renameNext: {
    label: "Keep it and rename the next row",
    ways: [key(RENAME_KEYS.next.toLowerCase())],
  },
  renamePrevious: {
    label: "Keep it and rename the row before",
    ways: [key("shift", RENAME_KEYS.next.toLowerCase())],
  },
  scrub: {
    label: "Change a value by dragging",
    ways: [{ keys: [], pointer: "drag the handle" }, key("updown")],
  },
  scrubFaster: { label: `Steps ${SCRUB_FACTOR.shift} times larger`, ways: [key("shift")] },
  scrubFiner: { label: `Steps ${1 / SCRUB_FACTOR.alt} times finer`, ways: [key("alt")] },
  scrubRevert: { label: "Back to the value before", ways: [key("escape")] },
} as const satisfies Record<string, Gesture>

export type GestureId = keyof typeof GESTURES

/** The sheet's sections of fixed gestures, in order. */
export const GESTURE_SECTIONS: readonly { readonly title: string; readonly ids: GestureId[] }[] = [
  { title: "Selection", ids: ["addToSelection", "selectBehind", "faceMenu", "escape"] },
  {
    title: "Study tree",
    ids: [
      "treeUpDown",
      "treeEnds",
      "treeOpen",
      "treeClose",
      "treeEdit",
      "treeRename",
      "treeDelete",
    ],
  },
  { title: "Renaming", ids: ["renameKeep", "renameCancel", "renameNext", "renamePrevious"] },
  { title: "Quantity fields", ids: ["scrub", "scrubFaster", "scrubFiner", "scrubRevert"] },
]

const MODE_LABEL: Record<NavMode, string> = {
  orbit: "Rotate the view",
  pan: "Pan the view",
  zoom: "Zoom",
}

const bindingWay = (b: NavBinding): Way => ({
  keys: [...(b.keys.mod ? ["mod"] : []), ...(b.keys.shift ? ["shift"] : [])],
  pointer: `${b.button} drag`,
})

/** What the mouse does in `preset`: one row per move, its bindings as the ways. */
export function mouseGestures(preset: NavPresetId): readonly Gesture[] {
  const { bindings } = NAV_PRESETS[preset]
  const rows = (["orbit", "pan", "zoom"] as const).flatMap((mode): Gesture[] => {
    const ways = bindings.filter((b) => b.mode === mode).map(bindingWay)
    // Shift+scroll pans and the wheel zooms in every preset (ViewNavigation).
    const extra: Way[] =
      mode === "pan"
        ? [{ keys: ["shift"], pointer: "wheel" }]
        : mode === "zoom"
          ? [{ keys: [], pointer: "wheel" }]
          : []
    const all = [...ways, ...extra]
    return all.length === 0 ? [] : [{ label: MODE_LABEL[mode], ways: some(all) }]
  })
  return [...rows, { label: "Fit the view", ways: [{ keys: [], pointer: "middle double-click" }] }]
}

/** A way as words: "Shift+click", "⇧+click", "Esc". */
export function wayText(way: Way, platform: Platform = PLATFORM): string {
  const keys = way.keys.map((k) => keyLabel(k, platform))
  const joined = platform === "mac" ? keys.join("") : keys.join("+")
  if (way.pointer === undefined) return joined
  return joined === "" ? way.pointer : `${joined}+${way.pointer}`
}
