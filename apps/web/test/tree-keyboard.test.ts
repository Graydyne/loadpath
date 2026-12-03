import { describe, expect, it } from "vitest"
import { treeKey, type TreeKeyRow } from "../src/components/tree/tree-keys"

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
