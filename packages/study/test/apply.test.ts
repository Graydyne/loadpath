import { describe, expect, it } from "vitest"
import { materialLibrary } from "@loadpath/contracts"
import { Result } from "effect"
import {
  commit,
  describeEntry,
  emptyStudy,
  itemsOf,
  redo,
  redoMove,
  startTimeline,
  targetFaces,
  undo,
  undoMove,
} from "../src"
import { agent, human } from "./fixtures"
import { apply, applyAll, bracketStudy, expectFailure, tryApply, withGeometry } from "./helpers"

describe("applyCommand", () => {
  it("adds items with sequential ids, the author as createdBy, and a history entry", () => {
    const study = withGeometry()
    const support = apply(study, { cmd: "support.add", kind: "fixed", target: "hole1" }, human)
    expect(support.created).toEqual(["support-1"])
    expect(itemsOf(support.study, "support")[0]?.createdBy).toEqual(human)
    const load = apply(
      support.study,
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      agent,
    )
    expect(load.created).toEqual(["load-1"])
    expect(itemsOf(load.study, "load")[0]?.createdBy).toEqual(agent)
    expect(load.entry).toMatchObject({ id: "h-3", author: agent, at: "2026-12-02T12:00:00.000Z" })
    expect(load.entry.cmd.cmd).toBe("load.add")
    expect(load.study.history.map((h) => h.cmd.cmd)).toEqual([
      "geometry.import",
      "support.add",
      "load.add",
    ])
  })

  it("never reuses an item id after removal", () => {
    const study = applyAll(withGeometry(), [
      { cmd: "load.add", kind: "gravity", value: "1 g", direction: "-Z" },
      { cmd: "item.remove", id: "load-1" },
    ])
    expect(
      apply(study, { cmd: "load.add", kind: "gravity", value: "1 g", direction: "-Z" }).created,
    ).toEqual(["load-2"])
  })

  it("refuses targeted commands before geometry is loaded", () => {
    const e = expectFailure(
      tryApply(emptyStudy, { cmd: "support.add", kind: "fixed", target: "hole1" }),
    )
    expect(e._tag).toBe("NoGeometry")
    expect(e.fix).toContain("geometry.import")
  })

  it("leaves the study unchanged when the target does not resolve", () => {
    const e = expectFailure(
      tryApply(withGeometry(), { cmd: "support.add", kind: "fixed", target: "hole9" }),
    )
    expect(e._tag).toBe("SelectorUnresolved")
  })

  it("requires cylindrical faces for pinned supports and bearing loads", () => {
    const study = withGeometry()
    expect(
      expectFailure(tryApply(study, { cmd: "support.add", kind: "pinned", target: "face.top" }))
        ._tag,
    ).toBe("TargetNotCylindrical")
    expect(
      expectFailure(
        tryApply(study, {
          cmd: "load.add",
          kind: "bearing",
          target: "face.top",
          value: "1 kN",
          direction: "+X",
        }),
      ).fix,
    ).toContain("hole1")
    expect(apply(study, { cmd: "support.add", kind: "pinned", target: "hole1" }).created).toEqual([
      "support-1",
    ])
  })

  it("assigns library and custom materials in internal units", () => {
    const lib = apply(emptyStudy, { cmd: "material.assign", material: "pla" }).study.materials
      .default
    // The library is the source: a data edit there must not break this test.
    expect(lib?.properties).toEqual(materialLibrary.pla)
    expect(lib?.properties.printed).toBe(true)
    const custom = apply(emptyStudy, {
      cmd: "material.assign",
      custom: { name: "Delrin", E: "3.1 GPa", nu: 0.35, density: "1.41 g/cm^3" },
    }).study.materials.default
    expect(custom?.id).toBeNull()
    expect(custom?.properties).toMatchObject({ E: 3100, yield: null, printed: false })
    expect(custom?.properties.density).toBeCloseTo(1.41e-9)
  })

  it("updates an item by re-validating its command with the patch", () => {
    const study = bracketStudy()
    const updated = apply(study, {
      cmd: "item.update",
      id: "load-1",
      patch: { value: "750 N", target: "f2" },
    }).study
    const load = itemsOf(updated, "load")[0]
    expect(load?.command.kind === "force" && load.command.value.value).toBe(750)
    expect(load?.target === null ? [] : load && targetFaces(load.target)).toEqual(["f2"])
    expect(load?.createdBy).toEqual(human)
  })

  it("explains a bad patch in terms of the item", () => {
    const e = expectFailure(
      tryApply(bracketStudy(), { cmd: "item.update", id: "load-1", patch: { value: "750" } }),
    )
    expect(e.message).toContain("Cannot update load-1")
    expect(e.message).toContain('field "value"')
    expect(e.message).toContain("no unit")
  })

  it("suggests the closest id for an unknown item", () => {
    const e = expectFailure(tryApply(bracketStudy(), { cmd: "item.remove", id: "load-11" }))
    expect(e._tag).toBe("ItemNotFound")
    expect(e.message).toContain("existing items: support-1, load-1")
    expect(e.fix).toContain('"load-1"')
  })

  it("suppresses and restores items", () => {
    const study = apply(bracketStudy(), {
      cmd: "item.suppress",
      id: "support-1",
      suppressed: true,
    }).study
    expect(itemsOf(study, "support")[0]?.suppressed).toBe(true)
    expect(
      apply(study, { cmd: "item.suppress", id: "support-1", suppressed: false }).study.items[0]
        ?.suppressed,
    ).toBe(false)
  })

  it("replaces a named set that is defined again", () => {
    const study = applyAll(withGeometry(), [
      { cmd: "selection.name", name: "mount", target: "hole1" },
      { cmd: "selection.name", name: "mount", target: "hole2" },
    ])
    expect(study.selections).toHaveLength(1)
    expect(study.selections[0]?.target.members[0]?.label).toBe("hole2")
  })

  it("sets study criteria and mesh settings", () => {
    const study = applyAll(emptyStudy, [
      { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "0.5 mm", name: "Bracket" },
      { cmd: "study.set", targetSafetyFactor: 3 },
      { cmd: "mesh.set", size: "2 mm" },
    ])
    expect(study.name).toBe("Bracket")
    expect(study.analysis).toMatchObject({
      type: "static",
      criteria: { targetSafetyFactor: 3, maxDisplacement: { value: 0.5 } },
    })
    expect(study.mesh.size).toMatchObject({ preset: null, size: { value: 2 } })
  })
})

describe("timeline", () => {
  it("undoes and redoes snapshots; a new change clears redo", () => {
    const a = withGeometry()
    const b = apply(a, { cmd: "material.assign", material: "steel-a36" }).study
    let t = commit(startTimeline(a), b)
    const undone = undo(t)
    if (Result.isFailure(undone)) throw new Error("undo failed")
    expect(undone.success.present).toBe(a)
    const redone = redo(undone.success)
    if (Result.isFailure(redone)) throw new Error("redo failed")
    expect(redone.success.present).toBe(b)
    t = commit(undone.success, apply(a, { cmd: "material.assign", material: "pla" }).study)
    expect(expectFailure(redo(t))._tag).toBe("NothingToRedo")
    expect(expectFailure(undo(startTimeline(a)))._tag).toBe("NothingToUndo")
  })
})

const states = () => {
  const a = withGeometry()
  const b = apply(a, { cmd: "material.assign", material: "steel-a36" }).study
  const c = apply(b, { cmd: "study.set", targetSafetyFactor: 2 }).study
  const d = apply(c, { cmd: "mesh.set", size: "fine" }).study
  return { a, b, c, d, t: commit(commit(commit(startTimeline(a), b), c), d) }
}
describe("timeline: several changes in one move", () => {
  it("undoes N steps at once and lists them newest first", () => {
    const { b, d, t } = states()
    const moved = undoMove(t, { steps: 2 })
    if (Result.isFailure(moved)) throw new Error(moved.failure.message)
    expect(moved.success.timeline.present).toBe(b)
    expect(moved.success.entries.map((e) => e.cmd.cmd)).toEqual(["mesh.set", "study.set"])
    const back = redoMove(moved.success.timeline, { steps: 2 })
    if (Result.isFailure(back)) throw new Error(back.failure.message)
    expect(back.success.timeline.present).toBe(d)
    expect(back.success.entries.map((e) => e.cmd.cmd)).toEqual(["study.set", "mesh.set"])
  })

  it("undoes through a history entry, and redoes up to one", () => {
    const { a, c, t } = states()
    const firstChange = t.present.history[1]?.id ?? ""
    const moved = undoMove(t, { to: firstChange })
    if (Result.isFailure(moved)) throw new Error(moved.failure.message)
    expect(moved.success.timeline.present).toBe(a)
    expect(moved.success.entries).toHaveLength(3)
    const lastRedone = c.history.at(-1)?.id ?? ""
    const back = redoMove(moved.success.timeline, { to: lastRedone })
    if (Result.isFailure(back)) throw new Error(back.failure.message)
    expect(back.success.timeline.present).toBe(c)
    expect(back.success.timeline.future).toHaveLength(1)
  })

  it("changes nothing when the move goes too far, and says how far it can go", () => {
    const { t } = states()
    const tooFar = expectFailure(undoMove(t, { steps: 4 }))
    expect(tooFar._tag).toBe("NothingToUndo")
    expect(tooFar.fix).toContain('"steps": 3')
    // h-1 (the import) is in the history but before the timeline started.
    expect(expectFailure(undoMove(t, { to: "h-1" })).message).toContain(
      "before this study was opened",
    )
    expect(expectFailure(undoMove(t, { to: "h-9" })).message).toContain("newest is h-4")
    expect(expectFailure(redoMove(t, { steps: 1 }))._tag).toBe("NothingToRedo")
  })
})

describe("who set the material and named sets", () => {
  it("records the author on the material and on each named set", () => {
    const study = applyAll(withGeometry(), [
      { cmd: "material.assign", material: "petg" },
      { cmd: "selection.name", name: "holes.mount", target: { names: ["hole1", "hole2"] } },
    ])
    expect(study.materials.default?.createdBy).toEqual(human)
    const renamed = apply(
      study,
      { cmd: "selection.name", name: "holes.mount", target: "hole1" },
      agent,
    ).study
    expect(renamed.selections[0]?.createdBy).toEqual(agent)
  })
})

describe("study.set with null", () => {
  it("clears one criterion and keeps the other", () => {
    const set = apply(withGeometry(), {
      cmd: "study.set",
      targetSafetyFactor: 2,
      maxDisplacement: "0.5 mm",
    }).study
    const cleared = apply(set, { cmd: "study.set", targetSafetyFactor: null }).study
    expect(cleared.analysis).toMatchObject({
      criteria: { targetSafetyFactor: null, maxDisplacement: { text: "0.5 mm" } },
    })
  })
})

describe("selection.remove", () => {
  it("deletes an unused named set, as one undoable history entry", () => {
    const study = applyAll(withGeometry(), [
      { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole" } } },
    ])
    const removed = apply(study, { cmd: "selection.remove", name: "holes.mount" })
    expect(removed.study.selections).toEqual([])
    expect(removed.entry.cmd.cmd).toBe("selection.remove")
    expect(describeEntry(removed.entry)).toBe(
      "Maya (human): Removed the named set of the front hole in the base and the back hole in the base",
    )
  })

  it("refuses while an item or another set targets it, naming them", () => {
    const e = expectFailure(
      tryApply(bracketStudy(), { cmd: "selection.remove", name: "holes.mount" }),
    )
    expect(e._tag).toBe("SelectionInUse")
    expect(e.message).toContain("support-1")
    expect(e.fix).toContain('"item.remove"')
  })

  it("suggests the closest name for a set that does not exist", () => {
    const e = expectFailure(
      tryApply(bracketStudy(), { cmd: "selection.remove", name: "holes.mnt" }),
    )
    expect(e._tag).toBe("SelectionNotFound")
    expect(e.message).toContain('"holes.mount"')
  })
})

describe("study.new", () => {
  it("clears the setup but keeps geometry, history and id counters; undo brings it back", () => {
    const before = applyAll(bracketStudy(), [
      { cmd: "study.set", targetSafetyFactor: 2, name: "Bracket" },
      { cmd: "mesh.set", size: "fine" },
    ])
    const cleared = apply(before, { cmd: "study.new" }, agent)
    const s = cleared.study
    expect(s.geometry).toBe(before.geometry)
    expect([s.selections, s.items]).toEqual([[], []])
    expect(s.materials.default).toBeNull()
    expect(s.name).toBeNull()
    expect(s.analysis).toEqual(emptyStudy.analysis)
    expect(s.mesh.size).toEqual({ preset: "auto" })
    expect(s.history.slice(0, -1)).toEqual(before.history)
    expect(describeEntry(cleared.entry)).toBe(
      "Claude (agent): Started a new study on the same part",
    )
    // Ids are never reused within a study, even across study.new.
    expect(apply(s, { cmd: "support.add", kind: "fixed", target: "hole1" }).created).toEqual([
      "support-2",
    ])
    const timeline = commit(startTimeline(before), s)
    const undone = undo(timeline)
    expect(Result.isSuccess(undone) && undone.success.present).toBe(before)
  })
})
