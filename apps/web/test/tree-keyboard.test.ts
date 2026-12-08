import { describe, expect, it } from "vitest"
import { bulkMenu, gestureOf, selectRow, type TreeSelection } from "../src/lib/tree-selection"
import {
  renameEnd,
  renameStep,
  TREE_KEYS,
  treeKey,
  type TreeKeyRow,
} from "../src/components/tree/tree-keys"

// Study › Fixtures (open) › Fixed-1, then Mesh. Fixed-1 can be renamed and deleted.
const rows: TreeKeyRow[] = [
  { id: "study", parentId: null, open: true, toggles: true },
  { id: "fixtures", parentId: "study", open: true, toggles: true },
  { id: "fixed1", parentId: "fixtures", edits: true, renames: true, deletes: true },
  { id: "mesh", parentId: "study", edits: true },
]

describe("treeKey (WAI-ARIA tree pattern)", () => {
  it("walks visible rows with the arrows, Home and End", () => {
    expect(treeKey(rows, "study", "ArrowDown")).toEqual({ focus: "fixtures" })
    expect(treeKey(rows, "mesh", "ArrowUp")).toEqual({ focus: "fixed1" })
    expect(treeKey(rows, "mesh", "ArrowDown")).toBeNull()
    expect(treeKey(rows, "fixed1", "Home")).toEqual({ focus: "study" })
    expect(treeKey(rows, "study", "End")).toEqual({ focus: "mesh" })
  })

  it("moves to the parent, then collapses it, with ArrowLeft", () => {
    expect(treeKey(rows, "fixed1", "ArrowLeft")).toEqual({ focus: "fixtures" })
    expect(treeKey(rows, "fixtures", "ArrowLeft")).toEqual({ action: "toggle" })
  })

  it("opens a closed folder, then enters it, with ArrowRight", () => {
    const closed = rows.map((r) => (r.id === "fixtures" ? { ...r, open: false } : r))
    expect(treeKey(closed, "fixtures", "ArrowRight")).toEqual({ action: "toggle" })
    expect(treeKey(rows, "fixtures", "ArrowRight")).toEqual({ focus: "fixed1" })
  })

  it("edits with Enter, renames with F2 and deletes with Delete only where offered", () => {
    expect(treeKey(rows, "mesh", "Enter")).toEqual({ action: "edit" })
    expect(treeKey(rows, "fixed1", "F2")).toEqual({ action: "rename" })
    expect(treeKey(rows, "fixed1", "Delete")).toEqual({ action: "delete", focus: "mesh" })
    expect(treeKey(rows, "mesh", "F2")).toBeNull()
    expect(treeKey(rows, "mesh", "Delete")).toBeNull()
  })
})

// Penpot's layer rename: Tab commits and renames the next row, Shift+Tab the previous one, and
// Escape is a cancel of its own kind, never an empty name a caller could take for a real one.
describe("renaming", () => {
  it("ends with a commit, a typed cancel, or a step to the next or previous row", () => {
    expect(renameEnd("Enter", false, "Bolt load")).toEqual({ kind: "commit", name: "Bolt load" })
    expect(renameEnd("Escape", false, "Bolt load")).toEqual({ kind: "cancel" })
    expect(renameEnd("Tab", false, "Bolt load")).toEqual({ kind: "next", name: "Bolt load" })
    expect(renameEnd("Tab", true, "Bolt load")).toEqual({ kind: "prev", name: "Bolt load" })
    expect(renameEnd("a", false, "Bolt load")).toBeNull()
  })

  it("steps over rows that cannot be renamed, in visible order", () => {
    const more: TreeKeyRow[] = [
      ...rows,
      { id: "force1", parentId: "loads", renames: true },
      { id: "force2", parentId: "loads", renames: true },
    ]
    expect(renameStep(more, "fixed1", "next")).toBe("force1")
    expect(renameStep(more, "force1", "next")).toBe("force2")
    expect(renameStep(more, "force2", "next")).toBeNull()
    expect(renameStep(more, "force1", "prev")).toBe("fixed1")
    expect(renameStep(more, "fixed1", "prev")).toBeNull()
  })
})

describe("the tree's key table", () => {
  it("names every key treeKey answers", () => {
    for (const keys of Object.values(TREE_KEYS))
      for (const key of keys)
        expect(
          [rows[0], rows[1], rows[2], rows[3]].some(
            (r) => r !== undefined && treeKey(rows, r.id, key) !== null,
          ),
          key,
        ).toBe(true)
  })
})

// Penpot's layers: Shift selects a range, ⌘ toggles one. Only setup items join a selection of
// several; a folder or the part is always selected on its own.
const ids = (s: TreeSelection | null) => (s === null ? null : [...s.ids].toSorted())
const keys = (k: Partial<Record<"shiftKey" | "metaKey" | "ctrlKey", boolean>>) => ({
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  ...k,
})
const labels = (m: readonly { label: string }[]) => m.map((x) => x.label)

describe("selecting several rows", () => {
  const order = ["study", "fixtures", "fixed1", "loads", "force1", "force2", "mesh"]
  const items = new Set(["fixed1", "force1", "force2"])
  const several = (id: string) => items.has(id)

  it("selects the range from the anchor with Shift, skipping folders", () => {
    const one = selectRow(null, order, "fixed1", "only", several)
    const range = selectRow(one, order, "force2", "range", several)
    expect(ids(range)).toEqual(["fixed1", "force1", "force2"])
    expect(range?.anchor).toBe("fixed1")
    // The anchor stays: a second Shift+click shrinks the range back toward it.
    expect(ids(selectRow(range, order, "force1", "range", several))).toEqual(["fixed1", "force1"])
  })

  it("adds and removes one row with ⌘, and an empty selection is none", () => {
    const one = selectRow(null, order, "force1", "only", several)
    const two = selectRow(one, order, "fixed1", "toggle", several)
    expect(ids(two)).toEqual(["fixed1", "force1"])
    const back = selectRow(two, order, "fixed1", "toggle", several)
    expect(ids(back)).toEqual(["force1"])
    expect(selectRow(back, order, "force1", "toggle", several)).toBeNull()
  })

  it("selects a folder or the part on its own, whatever the modifier", () => {
    const one = selectRow(null, order, "force1", "only", several)
    expect(ids(selectRow(one, order, "mesh", "toggle", several))).toEqual(["mesh"])
    expect(ids(selectRow(one, order, "loads", "range", several))).toEqual(["loads"])
  })

  it("reads Shift as a range and ⌘ (Ctrl off a Mac) as a toggle", () => {
    expect(gestureOf(keys({ shiftKey: true }), true)).toBe("range")
    expect(gestureOf(keys({ metaKey: true }), true)).toBe("toggle")
    expect(gestureOf(keys({ ctrlKey: true }), false)).toBe("toggle")
    expect(gestureOf(keys({ ctrlKey: true }), true)).toBe("only")
  })

  it("extends the range with Shift and the arrows", () => {
    expect(treeKey(rows, "fixed1", "ArrowDown", true)).toEqual({ focus: "mesh", extend: true })
    expect(treeKey(rows, "fixed1", "ArrowUp", true)).toEqual({ focus: "fixtures", extend: true })
    expect(treeKey(rows, "fixed1", "ArrowDown")).toEqual({ focus: "mesh" })
  })
})

describe("a row's menu in a selection of several", () => {
  it("offers Edit only when the items share a panel, and acts on all of them", () => {
    expect(labels(bulkMenu([{ suppressed: false }, { suppressed: true }], true))).toEqual([
      "Edit 2 items",
      "Suppress 2 items",
      "Delete 2 items",
    ])
    expect(labels(bulkMenu([{ suppressed: true }, { suppressed: true }], false))).toEqual([
      "Unsuppress 2 items",
      "Delete 2 items",
    ])
  })
})
