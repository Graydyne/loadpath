import { historyLabel, historyMoveSentence } from "@loadpath/contracts"
import { rawIdsIn } from "@loadpath/text"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect } from "./harness.ts"

/*
 * Undo, redo and the activity feed say a change in plain words: the place on the part ("the top
 * of the base"), the name someone gave an item ("Root joint bolts"), never a named set
 * ("holes.root"), a geometry handle ("face.top", "bolts1"), a raw face id ("f12"), an item id
 * ("load-1"), an item's numbered label ("Force-1") or an object spelt into text. The menus, the
 * feed and the agent's history_undo reply all read the recorded sentence, so one guard covers all
 * three.
 */

/** `agent`: the agent's reply, which may add a handle after a place for its next call. */
const plainWords = (text: string, agent = false) => {
  const snap = h.session.snapshot()
  const features =
    snap.geometry.status === "loaded" ? snap.geometry.features.map((f) => f.name) : []
  const handles = agent ? [] : [...features, "bolts1"]
  expect(rawIdsIn(text, { sets: ["holes.root"], handles }), text).toEqual([])
}

let h: Harness
const you = { kind: "human", name: "You" } as const

beforeAll(async () => {
  h = await connect({ app: true })
  const opened = await h.call("geometry_import", { sample: "robot-arm-link" })
  if (opened.isError) throw new Error(opened.text)
  const applied = await h.call("study_apply", {
    commands: [
      { cmd: "selection.name", name: "holes.root", target: "bolts1" },
      { cmd: "support.add", kind: "fixed", target: "holes.root" },
      { cmd: "support.add", kind: "fixed", target: "bolts1" },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "load.add", kind: "pressure", target: { faces: ["f3"] }, value: "0.2 MPa" },
    ],
  })
  if (applied.isError) throw new Error(applied.text)
  for (const cmd of [
    { cmd: "item.update", id: "load-1", patch: { value: "1200 N / 4" } },
    { cmd: "item.suppress", id: "load-2", suppressed: true },
    { cmd: "item.remove", id: "support-1" },
  ])
    if ((await h.call("study_apply", { commands: [cmd] })).isError)
      throw new Error(JSON.stringify(cmd))
}, 120_000)
afterAll(() => h.close())

describe("undo, redo and activity words on the robot arm link", () => {
  it("records every change in plain words", () => {
    const history = h.session.snapshot().history
    expect(history.length).toBeGreaterThan(5)
    for (const e of history) plainWords(e.change)
  })

  it("labels the next undo and redo, and the feed's sentence for a move, in plain words", async () => {
    const steps: string[] = []
    const replies: string[] = []
    for (let i = 0; i < 4; i++) {
      const snap = h.session.snapshot()
      steps.push(historyLabel("undo", snap.undoNext, you))
      const reply = await h.call("history_undo")
      expect(reply.isError).toBe(false)
      replies.push(reply.text.replace(/\bh-\d+\b/g, ""))
      const after = h.session.snapshot()
      steps.push(historyLabel("redo", after.redoNext, you))
      steps.push(historyMoveSentence("undo", after.redoNext ?? [], you))
    }
    const redone = await h.call("history_undo", { redo: true, steps: 2 })
    replies.push(redone.text.replace(/\bh-\d+\b/g, ""))
    for (const s of steps) plainWords(s)
    for (const r of replies) plainWords(r, true)
    expect(steps[0]).toMatch(
      /^Undo removed Root joint bolts \(fixed support on the 8 bolt holes around the large bore\)/,
    )
  })
})
