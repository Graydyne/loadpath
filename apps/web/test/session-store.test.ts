import { afterEach, describe, expect, it, vi } from "vitest"
import type { Author } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient, SnapshotResult } from "../src/client/session-client"
import { activityItems } from "../src/lib/activity"
import type { StudySnapshot } from "../src/protocol"
import { attachClient, exec, refresh, rollBackTo, useSession } from "../src/state/session-store"

const claude: Author = { kind: "agent", name: "Claude" }

const settle = () => new Promise((r) => setTimeout(r, 0))

async function attachMock(runDurationMs = 0) {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs })
  attachClient(c)
  await refresh()
  return c
}

afterEach(() => vi.useRealTimers())

describe("session store", () => {
  it("shows a refused run in the Run area, not as a toast", async () => {
    await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    const res = await exec({ cmd: "study.run" })
    expect(res.ok).toBe(false)
    expect(useSession.getState().runError).not.toBeNull()
  })

  it("puts Busy in the Run area while a run is going", async () => {
    const c = await attachMock(300)
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      expect((await exec(cmd)).ok).toBe(true)
    // study.run answers when the run ends; meanwhile the session refuses changes.
    const running = exec({ cmd: "study.run" })
    const busy = await exec({ cmd: "material.assign", material: "steel-a36" })
    expect(!busy.ok && busy.error.code).toBe("Busy")
    expect(useSession.getState().runError?.code).toBe("Busy")
    expect((await running).ok).toBe(true)
    c.close()
  })

  it("refreshes on an agent's command and points the agent cursor at what it touched", async () => {
    const c = await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    await c.execute({ cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    await settle()
    await refresh()
    const s = useSession.getState()
    expect(s.snapshot?.items.at(-1)?.createdBy).toEqual(claude)
    expect(s.agentFocus?.author).toEqual(claude)
    expect(s.agentFocus?.faces.length).toBeGreaterThan(0)
  })

  it("rolls back to a history entry with one undo per later change", async () => {
    await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    await exec({ cmd: "material.assign", material: "al-6061-t6" })
    await exec({ cmd: "support.add", kind: "fixed", target: "hole1" })
    await refresh()
    const first = useSession.getState().snapshot?.history[0]?.id ?? ""
    await rollBackTo(first)
    await refresh()
    const snap = useSession.getState().snapshot
    expect(snap?.history).toHaveLength(1)
    expect(snap?.material).toBeNull()
  })

  it("never replaces a snapshot with an older one that arrives late", async () => {
    const base = await new MockSessionClient().snapshot()
    if (!base.ok) throw new Error("snapshot")
    const at = (version: number): SnapshotResult => ({
      ok: true,
      snapshot: { ...base.snapshot, version } satisfies StudySnapshot,
    })
    const replies = [at(5), at(3)]
    const fake: SessionClient = {
      kind: "ws",
      execute: async () => ({ ok: true, value: null, events: [] }),
      snapshot: async () => replies.shift() ?? at(3),
      subscribe: () => () => undefined,
      fetchBlob: () => Promise.reject(new Error("no blobs")),
      onStatus: () => () => undefined,
      reconnect: () => undefined,
      close: () => undefined,
    }
    attachClient(fake)
    await refresh()
    await refresh()
    expect(useSession.getState().snapshot?.version).toBe(5)
  })
})

describe("activityItems", () => {
  it("merges history entries and session events by time", () => {
    const you: Author = { kind: "human", name: "You" }
    const entry = (id: string, at: string) => ({
      id,
      at,
      author: you,
      sentence: "You (human): Imported l-bracket.step",
      cmd: { cmd: "geometry.import", path: "l-bracket.step" } as const,
    })
    const items = activityItems(
      [entry("h1", "2026-01-01T10:00:00Z"), entry("h2", "2026-01-01T10:02:00Z")],
      [{ kind: "moved", id: "m1", at: "2026-01-01T10:01:00Z", direction: "undo" }],
    )
    expect(items.map((i) => (i.kind === "change" ? i.entry.id : i.id))).toEqual(["h1", "m1", "h2"])
  })
})
