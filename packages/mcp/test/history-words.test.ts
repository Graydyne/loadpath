import { historyLabel, historyMoveSentence } from "@loadpath/contracts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect } from "./harness.ts"

/*
 * Undo, redo and the activity feed say a change in plain words: the place on the part ("the top
 * of the base"), the item's name ("Force-1"), never a face handle ("face.top"), a raw face id
 * ("f12"), an item id ("load-1") or an object spelt into text. The menus, the feed and the agent's
 * history_undo reply all read the recorded sentence, so one guard covers all three.
 */

const FACE_HANDLE = /\bface\./
const FACE_ID = /\bf\d+\b/
const ITEM_ID = /\b(support|load|refine)-\d+\b/
const OBJECT = /\[object /
const plainWords = (text: string) => {
  expect(text).not.toMatch(FACE_HANDLE)
  expect(text).not.toMatch(FACE_ID)
  expect(text).not.toMatch(ITEM_ID)
  expect(text).not.toMatch(OBJECT)
}

let h: Harness
const you = { kind: "human", name: "You" } as const

beforeAll(async () => {
  h = await connect({ app: true })
  const opened = await h.call("geometry_import", { sample: "robot-arm-link" })
  if (opened.isError) throw new Error(opened.text)
  const applied = await h.call("study_apply", {
    commands: [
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
    for (let i = 0; i < 4; i++) {
      const snap = h.session.snapshot()
      steps.push(historyLabel("undo", snap.undoNext, you))
      const reply = await h.call("history_undo")
      expect(reply.isError).toBe(false)
      steps.push(reply.text.replace(/\bh-\d+\b/g, ""))
      const after = h.session.snapshot()
      steps.push(historyLabel("redo", after.redoNext, you))
      steps.push(historyMoveSentence("undo", after.redoNext ?? [], you))
    }
    const redone = await h.call("history_undo", { redo: true, steps: 2 })
    steps.push(redone.text.replace(/\bh-\d+\b/g, ""))
    for (const s of steps) plainWords(s)
    expect(steps[0]).toMatch(
      /^Undo removed Root joint bolts \(fixed support on the 8 bolt holes around the large bore\)/,
    )
  })
})
