import { describe, expect, it } from "vitest"
import { type Author, isCommandName } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { SERVER_CAPABILITIES } from "../src/client/ws-client"
import { canRun, commandById, type Ctx } from "../src/lib/commands"
import { RESULT_HIDDEN_REASON, resultHidden } from "../src/lib/result-shown"

// Probe and Section read the drawn contour. With results but no contour on screen (the plot
// hidden, a proposal waiting, the mesh quality plot on) they did nothing and gave no reason.

describe("resultHidden", () => {
  const shown = { results: true, plot: "vonMises", proposal: false, meshQuality: false } as const

  it("names why the contour is not drawn, or null when it is", () => {
    expect(resultHidden({ ...shown, results: false })).toBe("no-results")
    expect(resultHidden({ ...shown, proposal: true })).toBe("proposal")
    expect(resultHidden({ ...shown, meshQuality: true })).toBe("mesh-quality")
    expect(resultHidden({ ...shown, plot: null })).toBe("plot-hidden")
    expect(resultHidden(shown)).toBeNull()
  })

  it("says each reason as one plain sentence", () => {
    for (const reason of Object.values(RESULT_HIDDEN_REASON)) {
      expect(reason).toMatch(/\.$/)
      // A command that supplies what is missing ("study.run") may be named; nothing else dotted.
      const words = reason.replace(/[\w.]+/g, (w) => (isCommandName(w.replace(/\.$/, "")) ? "" : w))
      expect(words).not.toMatch(/\w\.\w/)
    }
  })
})

const stubCtx: Ctx = {
  snap: null,
  job: null,
  ui: {} as Ctx["ui"],
  capabilities: SERVER_CAPABILITIES,
  tabs: null,
  exec: () => Promise.reject(new Error("no session")),
  run: () => Promise.reject(new Error("no session")),
  toast: () => undefined,
  app: {
    openFile: () => undefined,
    navigate: () => undefined,
    playAgentDemo: () => undefined,
    openViewMenu: () => undefined,
    closeTab: () => undefined,
    checkForUpdates: null,
  },
}

/** The sample bracket, set up and run in the mock session. */
async function ranBracket() {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const you: Author = { kind: "human", name: "You" }
  for (const cmd of [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    { cmd: "study.run" },
  ] as const)
    expect((await c.execute(cmd, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  c.close()
  // The mock solves no volume; a real run's ids are all a section's commands look for.
  const results = r.snapshot.results
  if (results === null) throw new Error("the run has results")
  return {
    ...r.snapshot,
    results: { ...results, volume: {} as NonNullable<typeof results.volume> },
  }
}

describe("result tools", () => {
  it("say why they can't work while no result is drawn", async () => {
    const snap = await ranBracket()
    const ctx = (plot: string | null): Ctx => ({
      ...stubCtx,
      snap,
      ui: {
        plot,
        meshQuality: false,
        mode: { kind: "idle" },
        selection: [],
      } as unknown as Ctx["ui"],
    })
    expect(commandById("results.probe").disabledReason?.(ctx(null))).toBe(
      "Show a result plot first.",
    )
    expect(canRun(commandById("results.section"), ctx(null))).toBe(false)
    expect(canRun(commandById("results.probe"), ctx("vonMises"))).toBe(true)
    expect(canRun(commandById("results.section"), ctx("vonMises"))).toBe(true)
  })
})
