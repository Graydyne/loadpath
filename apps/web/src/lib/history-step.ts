import {
  type Author,
  type HistoryDirection,
  type HistoryEntry,
  type StepChange,
  commandSpec,
  historyLabel,
  historyMoveSentence,
} from "@loadpath/contracts"
import type { StudySnapshot } from "../protocol/snapshot"
import { tidyPartRefs } from "./format"

/** The person at this keyboard. Agents identify themselves through their MCP client name. */
export const LOCAL_AUTHOR: Author = { kind: "human", name: "You" }

/**
 * Undo or Redo as the title bar, menus and palette say it now: "Undo added force 500 N
 * on the top of the base, −Z (Claude)". The words are contracts' `historyLabel`, which an agent's
 * history_undo reply prints too.
 */
export const historyLabelOf = (direction: HistoryDirection, snap: StudySnapshot | null): string =>
  tidyPartRefs(
    historyLabel(
      direction,
      (direction === "undo" ? snap?.undoNext : snap?.redoNext) ?? null,
      LOCAL_AUTHOR,
    ),
  )

/** An undo or redo event's changes as the label names them. */
export const stepChanges = (entries: readonly HistoryEntry[]): StepChange[] =>
  entries.map((e) => ({
    author: e.author,
    // Entries from files older than recorded sentences say what kind of change it was.
    change: e.sentence ?? commandSpec(e.cmd.cmd).doing,
  }))

/** The activity row for an undo or redo: "You undid Claude's change: added force 500 N on …". */
export const movedSentence = (
  direction: HistoryDirection,
  entries: readonly HistoryEntry[],
  by: Author,
): string => {
  // The event lists an undo newest first; the words read oldest first, as the label does.
  const changes = stepChanges(direction === "undo" ? entries.toReversed() : entries)
  return tidyPartRefs(historyMoveSentence(direction, changes, by))
}

const FOLDER = { support: "fixtures", load: "loads", refine: "mesh" } as const
type ItemFolder = (typeof FOLDER)[keyof typeof FOLDER]

const folderOf = (id: string): ItemFolder | null => {
  const kind = id.split("-")[0]
  return kind === "support" || kind === "load" || kind === "refine" ? FOLDER[kind] : null
}

/** The newest item of a kind after a redo replayed its add: the add made it. */
const newestOf = (after: StudySnapshot, kind: keyof typeof FOLDER): string | null =>
  after.items.findLast((i) => i.kind === kind)?.id ?? null

/**
 * The study tree row an undo or redo changed, to select afterwards so you see what moved
 * (Excalidraw restores the selection with each history entry): the item it edited, or for an add
 * undone (the item is gone) its folder. Null when the change has no row (a criterion, a view).
 */
export function affectedRow(
  direction: HistoryDirection,
  entries: readonly Pick<HistoryEntry, "cmd">[],
  after: StudySnapshot,
): string | null {
  const newest = direction === "undo" ? entries[0] : entries.at(-1)
  if (newest === undefined) return null
  const c = newest.cmd
  const add = (kind: keyof typeof FOLDER) =>
    direction === "redo" ? (newestOf(after, kind) ?? FOLDER[kind]) : FOLDER[kind]
  switch (c.cmd) {
    case "item.update":
    case "item.suppress":
    case "item.remove":
      return after.items.some((i) => i.id === c.id) ? c.id : folderOf(c.id)
    case "support.add":
      return add("support")
    case "load.add":
      return add("load")
    case "mesh.refine":
      return add("refine")
    case "material.assign":
      return "part"
    case "geometry.import":
    case "study.new":
    case "study.set":
    case "study.goal":
    case "mesh.set":
    case "selection.name":
    case "selection.confirm":
    case "selection.remove":
    case "body.idealise":
    case "beam.set":
    case "shell.set":
    case "contact.set":
    case "connector.add":
    case "thermal.add":
      return null
  }
}
