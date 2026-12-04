import { describe, expect, it } from "vitest"
import type { Author } from "@loadpath/contracts"
import { planPlayback } from "../src/lib/agent-playback"
import type { HistoryEntry } from "@loadpath/contracts"
import type { StudySnapshot } from "../src/protocol"

// The demo dry run: Claude applied material, fixtures, a load and the target in one call; the tree
// filled in one frame and the cursor stopped once. A batch plays back step by step: each step says
// which new row it brings, and those rows stay hidden until their step plays.
const claude: Author = { kind: "agent", name: "Claude" }
const entry = (id: string, cmd: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    at: "",
    author: claude,
    change: "",
    sentence: "",
    cmd: { cmd, ...extra },
  }) as unknown as HistoryEntry
const item = (id: string, kind: string) => ({ id, kind, createdBy: claude, faces: [] })
const snap = (items: ReturnType<typeof item>[], selections: { name: string }[] = []) =>
  ({ items, selections, history: [] }) as unknown as StudySnapshot

describe("planPlayback", () => {
  it("gives each step the row it creates, in order, and hides those rows", () => {
    const before = snap([])
    const after = snap(
      [item("support-1", "support"), item("load-1", "load"), item("refine-1", "refine")],
      [{ name: "holes.mount" }],
    )
    const plan = planPlayback(before, after, [
      entry("h-1", "material.assign"),
      entry("h-2", "selection.name", { name: "holes.mount" }),
      entry("h-3", "support.add"),
      entry("h-4", "load.add"),
      entry("h-5", "mesh.refine"),
      entry("h-6", "study.set"),
    ])
    expect(plan.steps.map((s) => s.reveal)).toEqual([
      "part",
      "name-holes.mount",
      "support-1",
      "load-1",
      "refine-1",
      null,
    ])
    expect([...plan.hidden].toSorted()).toEqual([
      "load-1",
      "name-holes.mount",
      "refine-1",
      "support-1",
    ])
  })

  it("hides nothing that already existed", () => {
    const both = snap([item("support-1", "support")])
    const plan = planPlayback(both, both, [entry("h-1", "item.update", { id: "support-1" })])
    expect(plan.hidden.size).toBe(0)
    expect(plan.steps[0]?.reveal).toBe("support-1")
  })
})
