import { describe, expect, it, vi } from "vitest"

// Demo dry run: "Study solved in 25 s" (a toast) and "Run finished: holds" (the pill) said the
// same thing twice. One notice per event: the activity pill says a run finished; no toast.
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const { MockSessionClient } = await import("../src/client/mock/mock-session")
const { attachClient, exec, refresh, useSession } = await import("../src/state/session-store")

describe("a finished run", () => {
  it("is said once, by the activity pill", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 50 })
    attachClient(c)
    await refresh()
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      expect((await exec(cmd)).ok).toBe(true)
    toast.mockClear()
    expect((await exec({ cmd: "study.run" })).ok).toBe(true)
    await vi.waitFor(() => expect(useSession.getState().run.state).toBe("done"), { timeout: 4000 })
    expect(useSession.getState().activity.filter((a) => a.kind === "run")).toHaveLength(1)
    expect(toast).not.toHaveBeenCalled()
    c.close()
  })
})
