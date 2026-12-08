import { afterEach, describe, expect, it, vi } from "vitest"
import { progressOf, type Author, type SessionEvent } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient } from "../src/client/session-client"
import { attachClient, refresh, useSession } from "../src/state/session-store"

// State-machine audit #4: "the agent is working" was guessed from a 7 s window between its last
// command and a run starting, so an agent that thought for 8 s before study_run ran "idle", and a
// person's run started near agent activity read as the agent's. Run events name their author;
// working is read from them.
const claude: Author = { kind: "agent", name: "Claude" }
const maya: Author = { kind: "human", name: "Maya" }

/** A session client whose events the test sends. */
function eventClient() {
  const inner = new MockSessionClient({ agentLatencyMs: 0 })
  const listeners = new Set<(e: SessionEvent) => void>()
  const client: SessionClient = {
    capabilities: inner.capabilities,
    tabs: null,
    projects: null,
    recovery: inner.recovery,
    execute: (cmd, author) => inner.execute(cmd, author),
    snapshot: () => inner.snapshot(),
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    fetchBlob: (id, dtype, signal) => inner.fetchBlob(id, dtype, signal),
    onStatus: (l) => {
      l({ state: "mock", reason: "requested" })
      return () => undefined
    },
    reconnect: () => undefined,
    close: () => undefined,
  }
  const emit = (e: SessionEvent) => listeners.forEach((l) => l(e))
  return { client, emit }
}

afterEach(() => vi.useRealTimers())

describe("whether the agent is working", () => {
  it("follows the agent's run, however long it thought before starting it", async () => {
    vi.useFakeTimers()
    const { client, emit } = eventClient()
    attachClient(client)
    await refresh()
    vi.advanceTimersByTime(8_000)
    emit({ type: "run.progress", author: claude, progress: progressOf("meshing", 0 / 100) })
    vi.advanceTimersByTime(3_000)
    emit({ type: "run.progress", author: claude, progress: progressOf("solving", 40 / 100) })
    vi.advanceTimersByTime(3_000)
    expect(useSession.getState().agentWorking).toBe(true)
  })

  it("is idle during a person's run", async () => {
    vi.useFakeTimers()
    const { client, emit } = eventClient()
    attachClient(client)
    await refresh()
    emit({ type: "run.progress", author: maya, progress: progressOf("solving", 10 / 100) })
    vi.advanceTimersByTime(2_000)
    expect(useSession.getState().agentWorking).toBe(false)
  })
})
