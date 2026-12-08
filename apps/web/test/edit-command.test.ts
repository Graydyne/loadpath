import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import type { Author, CommandJson, ItemId } from "@loadpath/contracts"
import { stripComments, walk } from "../../../test/source-scan"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { changedOnly } from "../src/lib/edit-command"
import { loadCommand, type LoadDraft } from "../src/lib/load-command"
import { loadsOf } from "../src/lib/study-view"
import type { StudySnapshot } from "../src/protocol"

const you: Author = { kind: "human", name: "You" }
const claude: Author = { kind: "agent", name: "Claude" }

async function snapshot(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

const update = (patch: Record<string, unknown>, id = "load-1"): CommandJson =>
  ({ cmd: "item.update", id: id as ItemId, patch }) as CommandJson

describe("changedOnly", () => {
  const opened = update({ value: "500 N", direction: "-Z", target: "hole3" })

  it("keeps only the fields the editor changed", () => {
    const now = update({ value: "500 N", direction: "+X", target: "hole3" })
    expect(changedOnly(now, opened)).toEqual(update({ direction: "+X" }))
  })

  it("is null when nothing changed, comparing arrays by value", () => {
    const withPoint = update({ value: "200 N", point: [0, 0, 80] })
    expect(changedOnly(update({ value: "200 N", point: [0, 0, 80] }), withPoint)).toBeNull()
  })

  it("passes an add, an editor with no opening command, and another item through as they are", () => {
    const add: CommandJson = {
      cmd: "load.add",
      kind: "force",
      target: "hole3",
      value: "500 N",
      direction: "-Z",
    }
    expect(changedOnly(add, opened)).toBe(add)
    const now = update({ value: "600 N" })
    expect(changedOnly(now, null)).toBe(now)
    const other = update({ value: "500 N" }, "load-2")
    expect(changedOnly(other, opened)).toBe(other)
  })

  it("keeps what an agent changed while the editor was open", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)
    await c.execute(
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      you,
    )
    const load = loadsOf(await snapshot(c))[0]
    if (!load) throw new Error("no load")
    const draft: LoadDraft = {
      kind: "force",
      value: "500 N",
      direction: "-Z",
      target: "hole3",
      name: load.name ?? "",
    }
    const atOpen = loadCommand(load, draft)
    const agent = await c.execute(
      { cmd: "item.update", id: load.id, patch: { value: "750 N" } },
      claude,
    )
    expect(agent.ok, JSON.stringify(agent)).toBe(true)
    const send = changedOnly(loadCommand(load, { ...draft, direction: "+X" }), atOpen)
    if (send === null) throw new Error("the direction changed")
    const res = await c.execute(send, you)
    expect(res.ok, JSON.stringify(res)).toBe(true)
    const after = loadsOf(await snapshot(c))[0]
    expect(after?.command.value).toBe("750 N")
    expect(after !== undefined && "direction" in after.command && after.command.direction).toBe(
      "+X",
    )
  })
})

// An item editor that sends its whole state on OK reverts what an agent changed while it was
// open. Every inspector panel that builds an item.update sends it through changedOnly.
describe("item editors", () => {
  it("send only what changed", () => {
    const dir = join(import.meta.dirname, "../src/components/inspector")
    const offenders = walk(dir)
      .filter((f) => f.endsWith(".tsx"))
      .filter((f) => {
        const code = stripComments(readFileSync(f, "utf8"))
        return (
          (code.includes('"item.update"') || code.includes("loadCommand(")) &&
          !code.includes("changedOnly(")
        )
      })
      .map((f) => relative(dir, f))
    expect(offenders).toEqual([])
  })
})
