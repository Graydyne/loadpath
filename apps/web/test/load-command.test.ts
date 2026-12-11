import { describe, expect, it } from "vitest"
import type { Author, ItemId, AvailableLoadKind } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { loadCommand, type LoadDraft } from "../src/lib/load-command"
import { loadsOf, type LoadView } from "../src/lib/study-view"
import type { StudySnapshot } from "../src/protocol"

const you: Author = { kind: "human", name: "You" }

async function snapshot(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

/** A load as the snapshot carries it; loadCommand reads only its id and name. */
const existing: LoadView = {
  id: "load-3" as ItemId,
  kind: "load",
  type: "remote",
  name: null,
  label: "Remote Load-1",
  sentence: "",
  plain: "",
  suppressed: false,
  createdBy: you,
  faces: [],
  status: "ok",
  review: null,
  command: {
    cmd: "load.add",
    kind: "remote",
    value: "200 N",
    direction: "-Z",
    target: "hole3",
    point: [0, 0, 80],
  },
}

const draftFor = (kind: AvailableLoadKind): LoadDraft => {
  switch (kind) {
    case "remote":
      return {
        kind,
        value: "200 N",
        direction: "-Z",
        target: "hole3",
        name: "",
        point: [10, 0, 80],
      }
    case "gravity":
      return { kind, value: "9.81 m/s^2", direction: "-Z", name: "" }
    case "pressure":
      return { kind, value: "1 MPa", target: "face.top", name: "" }
    case "temperature":
      return { kind, value: "120 °C", reference: "25 °C", name: "" }
    case "force":
    case "bearing":
      return { kind, value: "500 N", direction: "-Z", target: "hole3", name: "" }
  }
}

describe("loadCommand", () => {
  it("sends the edited point when a remote load is updated", () => {
    expect(loadCommand(existing, draftFor("remote"))).toEqual({
      cmd: "item.update",
      id: "load-3",
      patch: { value: "200 N", direction: "-Z", target: "hole3", point: [10, 0, 80] },
    })
  })

  it("adds a force with its target and no point", () => {
    expect(loadCommand(undefined, draftFor("force"))).toEqual({
      cmd: "load.add",
      kind: "force",
      value: "500 N",
      direction: "-Z",
      target: "hole3",
    })
  })

  it("adds gravity without a target and pressure without a direction", () => {
    expect(loadCommand(undefined, draftFor("gravity"))).not.toHaveProperty("target")
    expect(loadCommand(undefined, draftFor("pressure"))).not.toHaveProperty("direction")
  })

  // The class of bug: a field the add command carries but the edit drops. Every field that
  // load.add sends (other than the kind) must also reach the item.update patch.
  it.each(["force", "pressure", "gravity", "bearing", "remote"] as const)(
    "edits a %s with every field it was added with",
    (kind) => {
      const add = loadCommand(undefined, draftFor(kind))
      const edit = loadCommand(existing, draftFor(kind))
      if (add.cmd !== "load.add" || edit.cmd !== "item.update") throw new Error("wrong commands")
      const { cmd: _cmd, kind: _kind, ...fields } = add
      expect(edit.patch).toMatchObject(fields)
    },
  )

  it("round-trips an edited point through the session", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)
    const first = draftFor("remote")
    if (first.kind !== "remote") throw new Error("draft")
    await c.execute(loadCommand(undefined, { ...first, point: [0, 0, 80] }), you)
    const added = loadsOf(await snapshot(c))[0]
    expect(added?.command.kind === "remote" && added.command.point).toEqual([0, 0, 80])
    const res = await c.execute(loadCommand(added, first), you)
    expect(res.ok, JSON.stringify(res)).toBe(true)
    const after = loadsOf(await snapshot(c))[0]
    expect(after?.command.kind === "remote" && after.command.point).toEqual([10, 0, 80])
  })
})
