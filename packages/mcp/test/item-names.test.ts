import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * The tools check a command before sending it, where the study's items are not known: an item's
 * name must pass that check and reach the session, which resolves it.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
  await h.call("geometry_import", { path: example("cantilever") })
  const setup = await h.call("study_apply", {
    commands: [
      { cmd: "material.assign", material: "steel-1018" },
      { cmd: "support.add", kind: "fixed", target: "face.-X" },
      {
        cmd: "load.add",
        kind: "force",
        target: "face.+X",
        value: "100 N",
        direction: "-Z",
        name: "Payload",
      },
    ],
  })
  expect(setup.isError).toBe(false)
})
afterAll(() => h.close())

describe("item names through the tools", () => {
  it("study_apply changes an item named by its name", async () => {
    const reply = await h.call("study_apply", {
      commands: [{ cmd: "item.update", id: "Payload", patch: { value: "150 N" } }],
    })
    expect(reply.isError, reply.text).toBe(false)
    const items = h.session.snapshot().items
    expect(items.find((i) => i.id === "load-1")?.command).toMatchObject({ value: "150 N" })
  })

  it("study_sweep takes the item's name", async () => {
    const reply = await h.call("study_sweep", {
      parameter: { item: "payload", field: "value" },
      values: ["-5 N"],
    })
    expect(reply.text).not.toContain("Item ids look like")
    expect(reply.isError, reply.text).toBe(false)
  })
})
