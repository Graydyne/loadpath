import type { SessionEvent } from "@loadpath/contracts"
import { afterEach, describe, expect, it, vi } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { ConnectionStatus, SessionClient } from "../src/client/session-client"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"

/*
 * The store against the real session core (MockSessionClient) across the session's lifecycle:
 * a Run the session answers from results it already has, and a server that restarts under a
 * client that stays connected.
 */

const SETUP = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
] as const

const closers: (() => void)[] = []
afterEach(() => {
  for (const close of closers.splice(0)) close()
})

describe("a Run answered from fresh results", () => {
  it("ends this client's run: it is not left running with the session idle", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    closers.push(() => c.close())
    attachClient(c)
    await refresh()
    for (const cmd of SETUP) expect((await exec(cmd)).ok).toBe(true)
    expect((await exec({ cmd: "study.run" })).ok).toBe(true)
    await vi.waitFor(() => expect(useSession.getState().run.state).toBe("done"))

    // "Up to date", and the person presses Run again: no job runs, no events come.
    const again = await exec({ cmd: "study.run" })
    expect(again.ok && (again.value as { outcome: string }).outcome).toBe("alreadyFresh")
    await refresh()
    expect(useSession.getState().snapshot?.run.state).toBe("idle")
    expect(useSession.getState().run.state).toBe("done")
  })
})

describe("a server restart", () => {
  it("shows the new server's study after reconnecting, whatever its version counter says", async () => {
    // One client keeps its store across reconnects; its server is replaced while it is offline.
    let server = new MockSessionClient({ agentLatencyMs: 0 })
    const statusListeners = new Set<(s: ConnectionStatus) => void>()
    const listeners = new Set<(e: SessionEvent) => void>()
    let offEvents = server.subscribe((e) => listeners.forEach((l) => l(e)))
    closers.push(() => offEvents())
    const client: SessionClient = {
      capabilities: server.capabilities,
      tabs: null,
      projects: null,
      recovery: server.recovery,
      execute: (cmd, author) => server.execute(cmd, author),
      snapshot: () => server.snapshot(),
      subscribe: (l) => {
        listeners.add(l)
        return () => listeners.delete(l)
      },
      fetchBlob: (id, dtype, signal) => server.fetchBlob(id, dtype, signal),
      onStatus: (l) => {
        statusListeners.add(l)
        l({ state: "connected", url: "ws://127.0.0.1:7878/" })
        return () => statusListeners.delete(l)
      },
      reconnect: () => undefined,
      close: () => undefined,
    }
    attachClient(client)
    await refresh()
    for (const cmd of SETUP) expect((await exec(cmd)).ok).toBe(true)
    await refresh()
    expect(useSession.getState().snapshot?.geometry.status).toBe("loaded")

    // The server restarts: a new session, whose versions count from 0 again, with no part.
    offEvents()
    server = new MockSessionClient({ agentLatencyMs: 0 })
    offEvents = server.subscribe((e) => listeners.forEach((l) => l(e)))
    for (const l of statusListeners) l({ state: "reconnecting", url: "x", attempt: 1, retryAt: 0 })
    for (const l of statusListeners) l({ state: "connected", url: "ws://127.0.0.1:7878/" })
    await refresh()
    expect(useSession.getState().snapshot?.geometry.status).toBe("none")
    expect(useSession.getState().run.state).toBe("idle")
  })
})
