import { afterEach, describe, expect, it, vi } from "vitest"
import type { Author, VolumeRef } from "@loadpath/contracts"
import { abortError } from "../src/client/blob-cache"
import type { BlobArrays, BlobDType } from "../src/protocol/blobs"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { SessionClient, SnapshotResult } from "../src/client/session-client"
import { SERVER_CAPABILITIES } from "../src/client/ws-client"
import { activityItems } from "../src/lib/activity"
import type { StudySnapshot } from "../src/protocol"
import { currentJob } from "../src/state/run"
import {
  attachClient,
  exec,
  importingIn,
  personActed,
  refresh,
  rollBackTo,
  useSession,
  resultsDrawable,
  wantVolume,
} from "../src/state/session-store"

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
  // Layout audit S2: opening the sample showed nothing for 1.5 s. The empty state reads this.
  it("says a part import is on its way until the session answers", async () => {
    await attachMock()
    const pending = exec({ cmd: "geometry.import", path: "l-bracket.step" })
    expect(importingIn(useSession.getState(), null)).toBe(true)
    await pending
    expect(importingIn(useSession.getState(), null)).toBe(false)
  })

  it("shows a refused run in the Run area, not as a toast", async () => {
    await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    const res = await exec({ cmd: "study.run" })
    expect(res.ok).toBe(false)
    expect(useSession.getState().run.state).toBe("failed")
  })

  it("keeps showing a run that is going when a change is refused as Busy", async () => {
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
    expect(useSession.getState().run).toMatchObject({ state: "running", by: { name: "You" } })
    expect((await running).ok).toBe(true)
    c.close()
  })

  it("ends the run in the Run area and the tree once the run finishes (audit #2)", async () => {
    const c = await attachMock(40)
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      expect((await exec(cmd)).ok).toBe(true)
    expect((await exec({ cmd: "study.run" })).ok).toBe(true)
    // Let the refreshes the run's events started land.
    for (let i = 0; i < 5; i++) await settle()
    const s = useSession.getState()
    expect(s.run.state).toBe("done")
    // One answer for "is a job going": what the Run area and the Results row both read.
    expect(currentJob(s.snapshot?.run ?? { state: "idle" }, s.run)).toBeNull()
    c.close()
  })

  it("refreshes on an agent's command and points the agent cursor at what it touched", async () => {
    const c = await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    await c.execute({ cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    await vi.waitFor(() => expect(useSession.getState().agentFocus?.author).toEqual(claude))
    const s = useSession.getState()
    expect(s.snapshot?.items.at(-1)?.createdBy).toEqual(claude)
    expect(s.agentFocus?.faces.length).toBeGreaterThan(0)
  })

  // Demo dry run: an agent's batch landed in one frame. Its rows now arrive one step at a time.
  it("plays an agent's batch back one row at a time", async () => {
    const c = await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    const seen: number[] = []
    const stop = useSession.subscribe((st, prev) => {
      if (st.hiddenRows !== prev.hiddenRows) seen.push(st.hiddenRows.size)
    })
    void c.execute({ cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    void c.execute(
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      claude,
    )
    await vi.waitFor(() => expect(seen.at(-1)).toBe(0), { timeout: 2000 })
    stop()
    // Both rows hidden, then one arrives per step.
    expect(seen).toEqual([2, 1, 0])
    expect(useSession.getState().agentFocus?.cmd).toBe("load.add")
  })

  // Demo dry run: the cursor still said "changing study settings" while the study ran.
  it("drops the agent's last words once a run starts", async () => {
    const c = await attachMock()
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      await exec(cmd)
    await c.execute({ cmd: "material.assign", material: "al-6061-t6" }, claude)
    await vi.waitFor(() => expect(useSession.getState().agentFocus?.cmd).toBe("material.assign"))
    await exec({ cmd: "study.run" })
    await vi.waitFor(() => expect(useSession.getState().run.state).toBe("done"), { timeout: 4000 })
    expect(useSession.getState().agentFocus?.cmd ?? null).not.toBe("material.assign")
  })

  // Coordinator review: "Claude working" stayed in the title bar after its run finished.
  it("reads the agent idle once its run has finished and nothing is in flight", async () => {
    const c = await attachMock(300)
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      await exec(cmd)
    void c.execute({ cmd: "study.run" }, claude)
    await vi.waitFor(() => expect(useSession.getState().agentWorking).toBe(true))
    await vi.waitFor(() => expect(useSession.getState().run.state).toBe("done"), { timeout: 4000 })
    await vi.waitFor(() => expect(useSession.getState().agentWorking).toBe(false), {
      timeout: 4000,
    })
  })

  it("reads the agent working for as long as its run goes", async () => {
    const c = await attachMock(3000)
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    ] as const)
      await exec(cmd)
    // The agent's run is known by the author its run events name (audit #4).
    await c.execute({ cmd: "material.assign", material: "al-6061-t6" }, claude)
    void c.execute({ cmd: "study.run" }, claude)
    await vi.waitFor(() => expect(useSession.getState().run.state).toBe("running"))
    await new Promise((r) => setTimeout(r, 2000))
    expect(useSession.getState().run.state).toBe("running")
    expect(useSession.getState().agentWorking).toBe(true)
  }, 10_000)

  it("shows the whole batch at once when the person acts", async () => {
    const c = await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    void c.execute({ cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    void c.execute(
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      claude,
    )
    await vi.waitFor(() => expect(useSession.getState().hiddenRows.size).toBeGreaterThan(0))
    personActed()
    expect(useSession.getState().hiddenRows.size).toBe(0)
  })

  it("ends the newer batch's playback when the person acts during an overlap", async () => {
    // Wait out an earlier test's person input, which makes every batch show at once for 1.5 s.
    await new Promise((r) => setTimeout(r, 1_500))
    const c = await attachMock()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    // Batch A: two steps (0 ms and 400 ms).
    void c.execute({ cmd: "support.add", kind: "fixed", target: "hole1" }, claude)
    void c.execute(
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      claude,
    )
    await vi.waitFor(() => expect(useSession.getState().hiddenRows.size).toBeGreaterThan(0))
    // Batch B arrives while A plays: four steps, 0 to 1200 ms after it lands.
    for (const value of ["100 N", "200 N", "300 N", "400 N"])
      void c.execute(
        { cmd: "load.add", kind: "force", target: "hole3", value, direction: "-Z" },
        claude,
      )
    await vi.waitFor(() => expect(useSession.getState().hiddenRows.size).toBeGreaterThan(2))
    // Let A's last step (400 ms) fire; B still has rows to reveal.
    await new Promise((r) => setTimeout(r, 500))
    expect(useSession.getState().hiddenRows.size).toBeGreaterThan(0)
    personActed()
    expect(useSession.getState().hiddenRows.size).toBe(0)
    const seq = useSession.getState().agentFocus?.seq
    await new Promise((r) => setTimeout(r, 1000))
    // Nothing played after the person acted.
    expect(useSession.getState().agentFocus?.seq).toBe(seq)
  }, 10_000)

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

  // State-machine audit #8: both scene loads shared one error, so a failed result load followed
  // by a part load that worked cleared it, and the verdict waited forever for a contour.
  it("keeps a failed result load failed when the part loads after it", async () => {
    const c = await attachMock()
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      { cmd: "study.run" },
    ] as const)
      await exec(cmd)
    await vi.waitFor(() => expect(useSession.getState().snapshot?.results).toBeTruthy())
    const snap = useSession.getState().snapshot
    const skin = snap?.results?.skin?.positions ?? ""
    let partArrives: (() => void) | undefined
    const part = new Promise<void>((resolve) => (partArrives = resolve))
    const failing: SessionClient = Object.assign(Object.create(c) as MockSessionClient, {
      fetchBlob: ((id, dtype, signal) =>
        id === skin
          ? Promise.reject(new Error("it belongs to an older run"))
          : part.then(() => c.fetchBlob(id, dtype, signal))) as SessionClient["fetchBlob"],
    })
    attachClient(failing)
    await refresh()
    await settle()
    expect(resultsDrawable(useSession.getState())).toBe(true)
    partArrives?.()
    await vi.waitFor(() => expect(useSession.getState().geometry).not.toBeNull())
    await settle()
    // The card says the contour could not load instead of waiting for it.
    expect(resultsDrawable(useSession.getState())).toBe(true)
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
      capabilities: SERVER_CAPABILITIES,
      tabs: null,
      projects: null,
      recovery: {
        offer: async () => null,
        restore: async () => ({ ok: true, value: null, events: [] }),
        discard: async () => undefined,
      },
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

  // The section's volume was loaded by a component keyed on the snapshot's object: every new
  // snapshot aborted the download and started it again.
  it("loads a section's volume once, however many snapshots arrive meanwhile", async () => {
    const ran = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    const you: Author = { kind: "human", name: "You" }
    for (const cmd of [
      { cmd: "geometry.import", path: "l-bracket.step" },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      { cmd: "study.run" },
    ] as const)
      expect((await ran.execute(cmd, you)).ok).toBe(true)
    const base = await ran.snapshot()
    ran.close()
    if (!base.ok || base.snapshot.results === null) throw new Error("a run with results")
    const results = base.snapshot.results
    const volume: VolumeRef = {
      positions: "vol-positions",
      elements: "vol-elements",
      nodes: 4,
      elementCount: 1,
      vonMises: "vol-vm",
      vonMisesElement: "vol-vm-element",
      error: "vol-error",
      displacement: "vol-displacement",
      displacementMagnitude: "vol-magnitude",
      safetyFactor: null,
      principal: null,
      trusted: "vol-trusted",
    }
    const lengths: Readonly<Record<string, number>> = {
      "vol-positions": 12,
      "vol-elements": 10,
      "vol-displacement": 12,
    }
    const calls = new Map<string, number>()
    const pending: (() => void)[] = []
    let version = base.snapshot.version
    const fake: SessionClient = {
      capabilities: SERVER_CAPABILITIES,
      tabs: null,
      projects: null,
      recovery: {
        offer: async () => null,
        restore: async () => ({ ok: true, value: null, events: [] }),
        discard: async () => undefined,
      },
      execute: async () => ({ ok: true, value: null, events: [] }),
      // A new object on every read, as decoding a snapshot makes.
      snapshot: async () => ({
        ok: true,
        snapshot: {
          ...base.snapshot,
          version: ++version,
          results: { ...results, volume: { ...volume } },
        },
      }),
      subscribe: () => () => undefined,
      fetchBlob: <D extends BlobDType>(id: string, dtype: D, signal?: AbortSignal) => {
        if (!id.startsWith("vol-")) return Promise.reject(new Error("not a volume blob"))
        calls.set(id, (calls.get(id) ?? 0) + 1)
        return new Promise<BlobArrays[D]>((resolve, reject) => {
          signal?.addEventListener("abort", () => reject(abortError()))
          const n = lengths[id] ?? 4
          const zeros: BlobArrays = {
            float32: new Float32Array(n),
            uint32: new Uint32Array(n),
            uint8: new Uint8Array(n),
          }
          pending.push(() => resolve(zeros[dtype]))
        })
      },
      onStatus: () => () => undefined,
      reconnect: () => undefined,
      close: () => undefined,
    }
    attachClient(fake)
    await refresh()
    wantVolume(true)
    for (let i = 0; i < 3; i++) await refresh()
    for (const release of pending) release()
    await vi.waitFor(() => expect(useSession.getState().volume).not.toBeNull())
    expect(calls.get("vol-positions")).toBe(1)
    wantVolume(false)
  })
})

describe("activityItems", () => {
  it("merges history entries and session events by time", () => {
    const you: Author = { kind: "human", name: "You" }
    const entry = (id: string, at: string) => ({
      id,
      at,
      author: you,
      change: "Imported l-bracket.step",
      sentence: "You (human): Imported l-bracket.step",
      cmd: { cmd: "geometry.import", path: "l-bracket.step" } as const,
    })
    const items = activityItems(
      [entry("h1", "2026-01-01T10:00:00Z"), entry("h2", "2026-01-01T10:02:00Z")],
      [
        {
          kind: "moved",
          id: "m1",
          at: "2026-01-01T10:01:00Z",
          direction: "undo",
          by: you,
          entries: [],
        },
      ],
    )
    expect(items.map((i) => (i.kind === "change" ? i.entry.id : i.id))).toEqual(["h1", "m1", "h2"])
  })
})

const snapWith = (positions: string | null) =>
  ({ results: positions === null ? null : { skin: { positions }, fields: {} } }) as never

// The agent dry run: for about a second the card said "Holds" over a grey part, before the
// contour came. The verdict waits for the result scene it describes (resultsDrawable).
describe("resultsDrawable", () => {
  it("waits for the result scene of this snapshot", () => {
    expect(resultsDrawable({ snapshot: snapWith("blob-2"), results: null })).toBe(false)
    expect(
      resultsDrawable({ snapshot: snapWith("blob-2"), results: { key: "blob-1" } as never }),
    ).toBe(false)
    expect(
      resultsDrawable({ snapshot: snapWith("blob-2"), results: { key: "blob-2" } as never }),
    ).toBe(true)
  })
  it("has nothing to wait for without result blobs", () => {
    expect(resultsDrawable({ snapshot: snapWith(null), results: null })).toBe(true)
    expect(resultsDrawable({ snapshot: null, results: null })).toBe(true)
  })
})
