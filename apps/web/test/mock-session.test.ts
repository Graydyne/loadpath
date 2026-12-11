import { describe, expect, it } from "vitest"
import {
  type Author,
  type CommandJson,
  type SessionEvent,
  materialLibrary,
  staticSummaryOf,
} from "@loadpath/contracts"
import { AGENT_FINAL_PART } from "../src/client/mock/agent-demo"
import { MockSessionClient } from "../src/client/mock/mock-session"
import type { StudySnapshot } from "../src/protocol"
import { loadsOf, supportsOf } from "../src/lib/study-view"
import { loadGeometryScene, loadResultScene } from "../src/state/scene-loader"

const you: Author = { kind: "human", name: "You" }
const claude: Author = { kind: "agent", name: "Claude" }
const quick = () => new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })

async function snapshot(c: MockSessionClient): Promise<StudySnapshot> {
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

async function setUp(client: MockSessionClient, extra: CommandJson[] = []) {
  const cmds: CommandJson[] = [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    {
      cmd: "support.add",
      kind: "fixed",
      target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
    },
    { cmd: "load.add", kind: "force", target: "hole3", value: "1500 N", direction: "-Z" },
    { cmd: "study.set", targetSafetyFactor: 2 },
    ...extra,
  ]
  for (const c of cmds) {
    const r = await client.execute(c, you)
    expect(r.ok, JSON.stringify(r)).toBe(true)
  }
}

async function run(client: MockSessionClient) {
  const done = new Promise<SessionEvent>((resolve) => {
    const off = client.subscribe((e) => {
      if (e.type === "run.finished" || e.type === "run.failed") {
        off()
        resolve(e)
      }
    })
  })
  const r = await client.execute({ cmd: "study.run" }, you)
  expect(r.ok, JSON.stringify(r)).toBe(true)
  return done
}

describe("MockSessionClient", () => {
  it("lists blocking problems before setup and refuses to run", async () => {
    const c = quick()
    await c.execute({ cmd: "geometry.import", path: "x.step" }, you)
    const snap = await snapshot(c)
    const errors = snap.problems.filter((p) => p.severity === "error").map((p) => p.code)
    expect(errors.toSorted()).toEqual(["NoLoads", "NoMaterial", "NoSupports"])
    const r = await c.execute({ cmd: "study.run" }, you)
    expect(r.ok).toBe(false)
  })

  it("resolves names and queries, and reports unresolved selectors with close matches", async () => {
    const c = quick()
    await c.execute({ cmd: "geometry.import", path: "x.step" }, you)
    const named = await c.execute(
      {
        cmd: "selection.name",
        name: "holes.mount",
        target: { query: { kind: "hole", largest: 2 } },
      },
      you,
    )
    expect(named.ok, JSON.stringify(named)).toBe(true)
    const bad = await c.execute({ cmd: "support.add", kind: "fixed", target: "hole9" }, you)
    expect(!bad.ok && bad.error.fix).toContain("hole")
  })

  it("solves the sharp-corner bracket: below target, singularity excluded, amber badge", async () => {
    const c = quick()
    await setUp(c)
    const e = await run(c)
    expect(e.type).toBe("run.finished")
    const summary = (await snapshot(c)).results?.summary
    const s = summary === undefined ? undefined : (staticSummaryOf(summary) ?? undefined)
    expect(s?.verdict.pass).toBe(false)
    expect(s?.singularities).toHaveLength(1)
    expect(s?.quality.badge).toBe("amber")
    expect(s?.peaks.vonMises.min).not.toBeNull()
    // The safety factor is the library's yield over the solved peak, short of the study's target.
    const { min, target } = s?.peaks.safetyFactor ?? { min: null, target: null }
    const yieldStrength = materialLibrary["al-6061-t6"].yield
    expect(min).toBeCloseTo((yieldStrength ?? 0) / (s?.peaks.vonMises.value ?? 1), 3)
    expect(target).toBe(2)
    expect(min).toBeLessThan(target ?? 0)
    expect(`${s?.verdict.headline} ${s?.verdict.detail}`).not.toMatch(/\bthe the\b/)
  })

  it("passes after a thicker, filleted iteration and keeps the setup", async () => {
    const c = quick()
    await setUp(c)
    const before = supportsOf(await snapshot(c))[0]?.faces
    await c.execute({ cmd: "geometry.import", path: AGENT_FINAL_PART }, claude)
    await run(c)
    const snap = await snapshot(c)
    expect(supportsOf(snap)[0]?.faces).toEqual(before)
    const s = snap.results ? (staticSummaryOf(snap.results.summary) ?? undefined) : undefined
    expect(s?.verdict.pass).toBe(true)
    expect(s?.peaks.safetyFactor.min).toBeGreaterThanOrEqual(
      s?.peaks.safetyFactor.target ?? Infinity,
    )
    expect(s?.singularities).toHaveLength(0)
    expect(s?.quality.badge).toBe("green")
  })

  it("records authors and undoes one step at a time", async () => {
    const c = quick()
    await setUp(c)
    await c.execute(
      { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
      claude,
    )
    const before = await snapshot(c)
    const gravity = loadsOf(before).find((l) => l.command.kind === "gravity")
    expect(gravity?.createdBy).toEqual(claude)
    expect(before.history.at(-1)?.sentence).toMatch(/^Claude \(agent\): /)
    const r = await c.execute({ cmd: "history.undo" }, you)
    expect(r.ok).toBe(true)
    const after = await snapshot(c)
    expect(loadsOf(after)).toHaveLength(1)
    expect(after.canRedo).toBe(true)
  })

  it("marks results stale when the setup changes after a run", async () => {
    const c = quick()
    await setUp(c)
    await run(c)
    expect((await snapshot(c)).results?.stale).toBe(false)
    await c.execute({ cmd: "study.set", targetSafetyFactor: 3 }, you)
    expect((await snapshot(c)).results?.stale).toBe(true)
  })

  it("serves tessellation and result blobs the scene loaders accept", async () => {
    const c = quick()
    await setUp(c)
    await run(c)
    const snap = await snapshot(c)
    const signal = new AbortController().signal
    if (snap.geometry.status !== "loaded" || snap.geometry.tessellation === null)
      throw new Error("no tessellation")
    const geo = await loadGeometryScene(c, snap.geometry.tessellation, signal)
    expect(geo.surface.faceIds).toContain("f11")
    expect(geo.outlines.length).toBeGreaterThan(0)
    const skin = snap.results?.skin
    const fields = snap.results?.fields
    if (!skin || !fields) throw new Error("no result blobs")
    const res = await loadResultScene(c, skin, fields, null, signal)
    expect(res.stress?.vonMises.length).toBe(res.surface.positions.length / 3)
    expect(res.stress?.trusted.some((t) => t === 0)).toBe(true)
  })
})

// The demo has to behave like the server: cancel stops the run and keeps the last good result.
describe("study.cancel in the mock", () => {
  it("stops a run, keeps the last results and says why they are stale", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 400 })
    await setUp(c)
    await run(c)
    // An unchanged study answers with its kept results without solving, so change it first.
    await c.execute({ cmd: "study.set", targetSafetyFactor: 3 }, you)
    const events: SessionEvent[] = []
    c.subscribe((e) => void events.push(e))
    const running = c.execute({ cmd: "study.run" }, you)
    await new Promise((r) => setTimeout(r, 50))
    expect((await c.execute({ cmd: "study.cancel" }, claude)).ok).toBe(true)
    const r = await running
    expect(r.ok ? null : r.error.code).toBe("RunCancelled")
    expect(events.find((e) => e.type === "run.cancelled")).toMatchObject({ by: claude })
    const snap = await snapshot(c)
    expect(snap.run.state).toBe("idle")
    expect(snap.results).toMatchObject({ stale: true, staleReason: "Last run was cancelled." })
  })

  it("refuses when nothing is running", async () => {
    const r = await quick().execute({ cmd: "study.cancel" }, you)
    expect(r.ok ? null : r.error.code).toBe("NothingToCancel")
  })
})

describe("geometry.query with a CadQuery-style string", () => {
  it("returns matched faces for a valid string and a fix for a parse error", async () => {
    const c = quick()
    await setUp(c)
    const ok = await c.execute(
      { cmd: "geometry.query", target: { query: "%CYLINDER and |Z" } },
      you,
    )
    expect(ok.ok, JSON.stringify(ok)).toBe(true)
    const bad = await c.execute({ cmd: "geometry.query", target: { query: ">>Z" } }, you)
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error.message).toMatch(/\S/)
  })
})
