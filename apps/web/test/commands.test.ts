import { describe, expect, it } from "vitest"
import { LOAD_KINDS, SUPPORT_KINDS, type Author } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { SERVER_CAPABILITIES } from "../src/client/ws-client"
import { COMMAND_SPECS, commandById, type CommandId, type Ctx } from "../src/lib/commands"
import type { StudySnapshot } from "../src/protocol"
import { LOAD_UI, SUPPORT_UI } from "../src/lib/item-kinds"

// `runCommand("fixture.advisr")` used to build and then do nothing: ids were plain strings.
describe("command ids", () => {
  it("are checked at compile time", () => {
    // @ts-expect-error: a misspelt id is not a CommandId
    const typo: CommandId = "fixture.advisr"
    const real: CommandId = "fixture.advisor"
    expect(COMMAND_SPECS.some((c) => c.id === typo)).toBe(false)
    expect(commandById(real).label).toBe("Fixtures Advisor")
  })

  it("are unique", () => {
    const ids = COMMAND_SPECS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("offer every fixture and load kind, titled from the kind table", () => {
    for (const k of SUPPORT_KINDS)
      expect(commandById(`fixture.${k}`).label).toBe(SUPPORT_UI[k].title)
    for (const k of LOAD_KINDS) expect(commandById(`load.${k}`).label).toBe(LOAD_UI[k].title)
  })
})

const stubCtx: Ctx = {
  snap: null,
  job: null,
  ui: {} as Ctx["ui"],
  capabilities: SERVER_CAPABILITIES,
  exec: () => Promise.reject(new Error("no session")),
  run: () => Promise.reject(new Error("no session")),
  toast: () => undefined,
  app: { openFile: () => undefined, navigate: () => undefined, playAgentDemo: () => undefined },
}

/** The sample L-bracket, imported and nothing else. */
async function bracket() {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const you: Author = { kind: "human", name: "You" }
  expect((await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

/** The editor and starting pick an advisor opens. */
function advise(id: "fixture.advisor" | "load.advisor", snap: StudySnapshot) {
  const opened: unknown[] = []
  const ui = { openEditor: (...a: unknown[]) => opened.push(a) } as unknown as Ctx["ui"]
  commandById(id).run({ ...stubCtx, snap, ui })
  return opened[0]
}

// The loads advisor used to suggest "hole3" by name, which only the sample bracket has.
describe("the advisors", () => {
  it("fix the sample bracket's bolt holes and load its free hole", async () => {
    const snap = await bracket()
    expect(advise("fixture.advisor", snap)).toMatchObject([
      { kind: "fixture" },
      [{ name: "hole1" }, { name: "hole3" }],
    ])
    expect(advise("load.advisor", snap)).toMatchObject([{ kind: "load" }, [{ name: "hole2" }]])
  })
})
