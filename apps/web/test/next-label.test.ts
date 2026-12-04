import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { Author, CommandJson } from "@loadpath/contracts"
import { TooltipProvider } from "@/components/ui/tooltip"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { FixturePanel } from "../src/components/inspector/FixturePanel"
import type { StudySnapshot } from "../src/protocol"

const you: Author = { kind: "human", name: "You" }
const FIXED: CommandJson = { cmd: "support.add", kind: "fixed", target: "hole1" }

async function snapshot(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

/** The Name field's placeholder in a new-fixture PropertiesPanel. */
const namePlaceholder = (snap: StudySnapshot) => {
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(FixturePanel, { snap, target: { new: "fixed" } }),
    ),
  )
  return /placeholder="(Fixed-\d+)"/.exec(html)?.[1]
}

// The placeholder guessed "count + 1": after adding Fixed-1 and Fixed-2 and deleting Fixed-1 it
// said "Fixed-2" while the session created "Fixed-3". The session's counters now name it.
describe("the next item's label", () => {
  it("is the label the session assigns, even after a delete", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const cmd of [{ cmd: "geometry.import", path: "l-bracket.step" }, FIXED, FIXED] as const)
      expect((await c.execute(cmd, you)).ok).toBe(true)
    const first = (await snapshot(c)).items[0]
    expect((await c.execute({ cmd: "item.remove", id: first?.id ?? "" }, you)).ok).toBe(true)

    const before = await snapshot(c)
    const shown = namePlaceholder(before)
    expect((await c.execute(FIXED, you)).ok).toBe(true)
    const after = await snapshot(c)
    const created = after.items.find((i) => !before.items.some((b) => b.id === i.id))
    expect(shown).toBe(created?.label)
    expect(shown).toBe("Fixed-3")
  })
})
