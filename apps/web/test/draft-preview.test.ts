import { beforeEach, describe, expect, it } from "vitest"
import type { Author, CommandJson, FaceId } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { type Draft, draftScene } from "../src/lib/draft-preview"
import { refineShapes } from "../src/lib/refine-glyphs"
import { geometryNames, type ItemView, itemView, type RefineView } from "../src/lib/study-view"
import type { StudySnapshot } from "../src/protocol"
import type { Editor } from "../src/state/editor"
import { useUi } from "../src/state/ui-store"

/*
 * The open panel's draft is drawn from the very command its OK sends: once that command is
 * applied, the item the session makes is the one the draft showed.
 */

const you: Author = { kind: "human", name: "You" }

const SETUP: readonly CommandJson[] = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
]

async function snapshot(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

async function bracket(): Promise<{ client: MockSessionClient; snap: StudySnapshot }> {
  const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  for (const c of SETUP) {
    const r = await client.execute(c, you)
    if (!r.ok) throw new Error(r.error.message)
  }
  return { client, snap: await snapshot(client) }
}

const facesOf = (snap: StudySnapshot, name: string): FaceId[] =>
  (geometryNames(snap).find((n) => n.name === name)?.faces ?? []) as FaceId[]

/** The item OK made or changed: what the draft must have shown. */
const shown = (v: ItemView) => ({
  kind: v.kind,
  type: v.type,
  command: v.command,
  faces: v.faces.toSorted(),
})

async function applied(client: MockSessionClient, draft: Draft, id: string): Promise<ItemView> {
  const r = await client.execute(draft.command, you)
  if (!r.ok) throw new Error(r.error.message)
  const item = (await snapshot(client)).items.find((i) => i.id === id)
  const view = item === undefined ? null : itemView(item)
  if (view === null) throw new Error(`no ${id} after OK`)
  return view
}

describe("a panel's draft is what its OK applies", () => {
  it("a new fixture", async () => {
    const { client, snap } = await bracket()
    const draft: Draft = {
      command: { cmd: "support.add", kind: "pinned", target: "hole2" },
      faces: facesOf(snap, "hole2"),
    }
    const scene = draftScene(snap, draft)
    expect(scene?.hidden).toBeNull()
    const [ghost] = scene?.supports ?? []
    if (ghost === undefined) throw new Error("no fixture drawn")
    expect(shown(ghost)).toEqual(shown(await applied(client, draft, "support-2")))
  })

  it("an edited load hides its committed glyph and points the new way", async () => {
    const { client, snap } = await bracket()
    const draft: Draft = {
      command: { cmd: "item.update", id: "load-1", patch: { value: "750 N", direction: "+X" } },
      faces: facesOf(snap, "hole3"),
    }
    const scene = draftScene(snap, draft)
    expect(scene?.hidden).toBe("load-1")
    const [ghost] = scene?.loads ?? []
    if (ghost === undefined) throw new Error("no load drawn")
    expect(ghost.direction).toEqual([1, 0, 0])
    expect(shown(ghost)).toEqual(shown(await applied(client, draft, "load-1")))
  })

  it("a pressure pulling out keeps its sign, so its arrows flip", async () => {
    const { snap } = await bracket()
    const scene = draftScene(snap, {
      command: { cmd: "load.add", kind: "pressure", target: "face.top", value: "-2 MPa" },
      faces: facesOf(snap, "face.top"),
    })
    expect(scene?.loads[0]?.command).toMatchObject({ value: "-2 MPa" })
    expect(scene?.loads[0]?.direction).toBeUndefined()
  })

  it("a mesh control", async () => {
    const { client, snap } = await bracket()
    const draft: Draft = {
      command: { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" },
      faces: facesOf(snap, "hole1"),
    }
    const [ghost] = draftScene(snap, draft)?.refinements ?? []
    if (ghost === undefined) throw new Error("no mesh control drawn")
    expect(shown(ghost)).toEqual(shown(await applied(client, draft, "refine-1")))
  })

  it("draws nothing for an item that is gone", async () => {
    const { snap } = await bracket()
    const draft: Draft = {
      command: { cmd: "item.update", id: "load-9", patch: { value: "1 N" } },
      faces: [],
    }
    expect(draftScene(snap, draft)).toBeNull()
  })
})

const refine = (command: RefineView["command"], suppressed = false): RefineView => ({
  id: "refine-1" as RefineView["id"],
  kind: "refine",
  type: "refine",
  name: null,
  label: "Mesh Control-1",
  sentence: "",
  plain: "",
  suppressed,
  createdBy: you,
  faces: "target" in command ? ["f1"] : [],
  status: null,
  review: null,
  command,
})

describe("mesh control glyphs", () => {
  const surface = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
  }
  const byFace = new Map([["f1" as FaceId, [0]]])

  it("tints refined faces and outlines a ball in mm", () => {
    const shapes = refineShapes(
      [
        refine({ cmd: "mesh.refine", target: "f1", size: "1 mm" }),
        refine({
          cmd: "mesh.refine",
          around: { center: [1, 2, 3], radius: "0.5 cm" },
          size: "1 mm",
        }),
      ],
      surface,
      byFace,
    )
    expect(shapes.tint).toHaveLength(9)
    expect(shapes.balls).toEqual([{ center: [1, 2, 3], radius: 5 }])
  })

  it("leaves suppressed ones out", () => {
    const shapes = refineShapes(
      [refine({ cmd: "mesh.refine", target: "f1", size: "1 mm" }, true)],
      surface,
      byFace,
    )
    expect(shapes).toEqual({ tint: new Float32Array(), balls: [] })
  })
})

const ui = () => useUi.getState()
const drawn = () => (ui().mode.kind === "editing" ? ui().mode : null)

describe("the draft lives with the open editor", () => {
  const FORCE: Editor = { kind: "load", target: { new: "force" } }
  const draft: Draft = {
    command: { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
    faces: [],
  }
  beforeEach(() => useUi.setState(useUi.getInitialState(), true))

  it("is dropped when the editor closes or a plot replaces it", () => {
    ui().openEditor(FORCE, [])
    ui().setDraft(draft)
    expect(drawn()).toMatchObject({ draft })
    ui().closeEditor()
    expect(ui().mode).toEqual({ kind: "idle" })
    ui().openEditor(FORCE, [])
    ui().setDraft(draft)
    ui().showPlot("vonMises")
    expect(ui().mode).toEqual({ kind: "idle" })
  })

  it("cannot be set with no editor open, and a new editor starts without one", () => {
    ui().setDraft(draft)
    expect(ui().mode).toEqual({ kind: "idle" })
    ui().openEditor(FORCE, [])
    ui().setDraft(draft)
    ui().openEditor({ kind: "fixture", target: { new: "fixed" } }, [])
    expect(drawn()).not.toHaveProperty("draft")
  })
})
