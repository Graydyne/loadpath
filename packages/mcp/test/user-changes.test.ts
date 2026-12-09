import { rawIdsIn } from "@loadpath/text"
import { Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * Bridged to the app, the person may change the study between two of the agent's calls. The next
 * reply says what they changed, in the history's own words, so the agent does not build on a
 * setup that is no longer there.
 */

const maya = { kind: "human", name: "Maya" } as const
const LINE = /^Since your last command, the user changed: .*$/m

let h: Harness | null = null
afterEach(async () => {
  await h?.close()
  h = null
})

const bracket = async (options: { app?: boolean } = {}): Promise<Harness> => {
  const harness = await connect(options)
  const imported = await harness.call("geometry_import", { path: example("l-bracket") })
  if (imported.isError) throw new Error(imported.text)
  const applied = await harness.call("study_apply", {
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    ],
  })
  if (applied.isError) throw new Error(applied.text)
  return harness
}

const changeLine = (text: string): string | null => LINE.exec(text)?.[0] ?? null

describe("what the user changed since the agent's last command", () => {
  it("lists the person's changes in plain words on the next reply, once", async () => {
    h = await bracket({ app: true })
    await h.session.execute({ cmd: "item.update", id: "load-1", patch: { value: "200 N" } }, maya)
    await h.session.execute({ cmd: "item.remove", id: "support-1" }, maya)
    const reply = await h.call("study_snapshot")
    const line = changeLine(reply.text)
    expect(line).not.toBeNull()
    expect(line).toMatch(/500 N → 200 N/)
    expect(line).toMatch(/removed .*fixed support/i)
    expect(rawIdsIn(line ?? "", { sets: [], handles: [] })).toEqual([])
    // Said once: the next reply has nothing new to report.
    expect(changeLine((await h.call("study_snapshot")).text)).toBeNull()
  })

  it("says nothing when only the agent changed the study", async () => {
    h = await bracket({ app: true })
    const reply = await h.call("study_apply", {
      commands: [{ cmd: "item.update", id: "load-1", patch: { value: "300 N" } }],
    })
    expect(changeLine(reply.text)).toBeNull()
  })

  it("names the person undoing a change", async () => {
    h = await bracket({ app: true })
    await h.session.execute({ cmd: "history.undo" }, maya)
    const line = changeLine((await h.call("study_snapshot")).text)
    expect(line).toMatch(/undid /)
  })

  it("keeps the line short however much the person changed", async () => {
    h = await bracket({ app: true })
    for (const value of ["100 N", "200 N", "300 N", "400 N", "600 N", "700 N", "800 N"])
      await h.session.execute({ cmd: "item.update", id: "load-1", patch: { value } }, maya)
    const line = changeLine((await h.call("study_snapshot")).text) ?? ""
    expect(line).toMatch(/and 4 more/)
    expect(line.length).toBeLessThanOrEqual(400)
  })

  it("adds the changes to a JSON reply as a field", async () => {
    h = await bracket({ app: true })
    await h.session.execute({ cmd: "item.remove", id: "support-1" }, maya)
    const reply = await h.call("study_snapshot", { format: "json" })
    const changes = Schema.decodeUnknownSync(
      Schema.Struct({ userChanges: Schema.Array(Schema.String) }),
    )(reply.structured).userChanges
    expect(changes).toHaveLength(1)
    expect(JSON.parse(reply.text)).toMatchObject({ userChanges: changes })
  })

  it("has no line headless, where nobody else is in the study", async () => {
    h = await bracket()
    await h.session.execute({ cmd: "item.remove", id: "support-1" }, maya)
    expect(changeLine((await h.call("study_snapshot")).text)).toBeNull()
  })
})
