import { AVAILABLE_LOAD_KINDS, AVAILABLE_SUPPORT_KINDS, type FaceId } from "@loadpath/contracts"
import { faceName } from "@loadpath/study"
import type { MenuEntry } from "../components/common/menus"
import { canRun, commandById, shortcutOf, type CommandId, type Ctx } from "./commands"
import { partPlaces } from "./study-view"

/*
 * What the viewport's right-click menu and Select Other list say, from what is under the pointer.
 * Every row but Select Other runs a registry command (lib/commands), so ⌘K, the shortcuts and
 * agents reach the same actions; the menu only says where ("here"). Faces are named in words.
 */

/** What the menu needs from the app besides the command context. */
export interface MenuActions {
  /** The command context as it is now, after a row changed the selection. */
  readonly fresh: () => Ctx
  /** Select these faces, replacing the selection (or fill the open panel's selection box). */
  readonly select: (faces: readonly FaceId[]) => void
  /** Open the Select Other list for the faces under the pointer. */
  readonly selectOther: () => void
  /** Show a face through the part while its row is pointed at (null: none). */
  readonly xray: (face: FaceId | null) => void
}

/** A row that runs registry command `id`, once `before` has said where. */
function row(c: Ctx, id: CommandId, act: MenuActions, before?: () => void): MenuEntry | null {
  const cmd = commandById(id)
  // A row that cannot run here is left out: the menu offers what applies to this spot.
  if (before === undefined && !canRun(cmd, c)) return null
  return {
    label: cmd.label,
    icon: cmd.icon,
    ...shortcutOf(cmd),
    onSelect: () => {
      before?.()
      const now = act.fresh()
      if (canRun(cmd, now)) cmd.run(now)
    },
  }
}

const present = (rows: readonly (MenuEntry | null)[]): MenuEntry[] =>
  rows.filter((r): r is MenuEntry => r !== null)

/** Starts a group: a separator before the first row of `rows`. */
const group = (rows: readonly MenuEntry[]): MenuEntry[] =>
  rows.map((r, i) => (i === 0 ? { ...r, separatorBefore: true } : r))

/**
 * The right-click menu for `faces` (under the pointer, nearest first; none over empty space):
 * add a fixture or load here, Select Other, Normal To, Zoom to Selection, Previous View, a note.
 * A face already in the selection acts for the whole selection, as SolidWorks does.
 */
export function contextMenuItems(c: Ctx, faces: readonly FaceId[], act: MenuActions): MenuEntry[] {
  const target = here(c, faces)
  // The view rows act on the face under the pointer: it is selected first.
  const pick = target.length === 0 ? undefined : () => act.select(target)
  const view = present([
    pick === undefined ? row(c, "view.fit", act) : null,
    row(c, "view.normal", act, pick),
    pick === undefined ? null : row(c, "view.zoomSelection", act, pick),
    row(c, "view.previous", act),
  ])
  if (pick === undefined || c.snap === null) return view
  const fixtures = present(AVAILABLE_SUPPORT_KINDS.map((k) => row(c, `fixture.${k}`, act, pick)))
  const loads = present(
    AVAILABLE_LOAD_KINDS.filter((k) => k !== "gravity").map((k) => row(c, `load.${k}`, act, pick)),
  )
  const note: MenuEntry = {
    label: "Add note here",
    icon: "notes",
    onSelect: () => {
      pick()
      act.fresh().ui.setOpen("notes", true)
    },
  }
  return [
    { label: "Add fixture here", icon: "fixed", onSelect: () => {}, submenu: fixtures },
    { label: "Add external load here", icon: "force", onSelect: () => {}, submenu: loads },
    ...(faces.length > 1
      ? [{ label: "Select other", icon: "select-other", onSelect: act.selectOther } as const]
      : []),
    ...group(view),
    ...group([note]),
  ]
}

/** The faces a row acts on: the selection when the face under the pointer is in it, else that face. */
function here(c: Ctx, faces: readonly FaceId[]): readonly FaceId[] {
  const first = faces[0]
  if (first === undefined) return []
  const selected = c.ui.mode.kind === "editing" ? [] : c.ui.selection
  return selected.includes(first) ? selected : [first]
}

const capitalise = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/**
 * Select Other: every face under the pointer, nearest first, in words. Pointing at a row shows
 * its face through the part; choosing it selects it (or adds it to the open panel's box).
 */
export function selectOtherItems(c: Ctx, faces: readonly FaceId[], act: MenuActions): MenuEntry[] {
  const places = partPlaces(c.snap)
  const seen = new Map<string, number>()
  return faces.map((f) => {
    const words = capitalise(places === null ? "a face" : faceName(places, f))
    // Two faces can share their words (the two halves of a hole); keep each row its own.
    const n = (seen.get(words) ?? 0) + 1
    seen.set(words, n)
    return {
      label: n === 1 ? words : `${words} (${n})`,
      icon: "select-other",
      onSelect: () => act.select([f]),
      onPreview: (on) => act.xray(on ? f : null),
    }
  })
}
