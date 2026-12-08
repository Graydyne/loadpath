import { describe, expect, it } from "vitest"
import { example, fail, newSession, ok } from "./helpers.ts"

/** A cantilever with a named support, a named load and two loads that share a name. */
const setUp = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "steel-1018" },
      { cmd: "support.add", kind: "fixed", target: "face.-X", name: "Wall" },
      {
        cmd: "load.add",
        kind: "force",
        target: "face.+X",
        value: "100 N",
        direction: "-Z",
        name: "Payload",
      },
      {
        cmd: "load.add",
        kind: "force",
        target: "face.+X",
        value: "1 N",
        direction: "-Z",
        name: "Tip",
      },
      {
        cmd: "load.add",
        kind: "force",
        target: "face.+X",
        value: "2 N",
        direction: "-Z",
        name: "tip",
      },
    ],
  })
  return session
}

const item = (session: Awaited<ReturnType<typeof setUp>>, id: string) =>
  session.snapshot().items.find((i) => i.id === id)

describe("an item's name goes wherever its id goes", () => {
  it("updates, suppresses and removes an item by its name, any case, and records its id", async () => {
    const session = await setUp()
    await ok(session, { cmd: "item.update", id: "payload", patch: { value: "200 N" } })
    expect(item(session, "load-1")?.command).toMatchObject({ value: "200 N" })
    await ok(session, { cmd: "item.suppress", id: "Wall", suppressed: true })
    expect(item(session, "support-1")?.suppressed).toBe(true)
    await ok(session, { cmd: "study.apply", commands: [{ cmd: "item.remove", id: "PAYLOAD" }] })
    expect(item(session, "load-1")).toBeUndefined()
    // The history holds the id, so undo and the change list stay exact.
    const last = session.snapshot().history.at(-1)
    expect(JSON.stringify(last)).toContain("load-1")
  })

  it("sweeps an item named by its name", async () => {
    const session = await setUp()
    // An invalid value is refused row by row without solving: the command itself is accepted.
    const sweep = await ok(session, {
      cmd: "study.sweep",
      parameter: { item: "Payload", field: "value" },
      values: ["-5 N"],
    })
    expect(sweep.value).toMatchObject({ rows: [{ value: "-5 N", ok: false }] })
  })

  it("refuses a name two items share, naming each with its id", async () => {
    const session = await setUp()
    const error = await fail(session, { cmd: "item.remove", id: "Tip" })
    expect(error.code).toBe("ItemNotFound")
    expect(error.message).toContain('"Tip"')
    expect(error.message).toContain("load-2")
    expect(error.message).toContain("load-3")
  })

  it("refuses a name no item has, listing the names and ids there are", async () => {
    const session = await setUp()
    const error = await fail(session, {
      cmd: "item.update",
      id: "Bracket",
      patch: { value: "1 N" },
    })
    expect(error.code).toBe("ItemNotFound")
    expect(error.message).toContain("Payload (load-1)")
    expect(error.fix).not.toContain("look like")
  })
})
