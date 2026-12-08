import { describe, expect, it } from "vitest"
import { type Author, type HistoryEntry, historyLabel, progressOf } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { activityItems } from "../src/lib/activity"
import { LOCAL_AUTHOR } from "../src/lib/history-step"
import { compactArgs, runningRow, runSteps, toolRow } from "../src/lib/tool-rows"
import { BRACKET_SETUP } from "../src/gallery/seed"
import type { StudySnapshot } from "../src/protocol"

const claude: Author = { kind: "agent", name: "Claude Code" }

async function studyAfter(cmds: readonly Parameters<MockSessionClient["execute"]>[0][]) {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  for (const cmd of [...BRACKET_SETUP, ...cmds]) await c.execute(cmd, claude)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot as StudySnapshot
}

describe("an activity row", () => {
  // The row and the Undo menu must name a change the same way: both come from the entry's sentence.
  it("says a change in the undo label's words, without its author or a face id", async () => {
    const snap = await studyAfter([
      { cmd: "load.add", kind: "force", target: "hole3", value: "147 N", direction: "-Z" },
    ])
    const entry = snap.history.at(-1)
    if (entry === undefined) throw new Error("no history")
    const row = toolRow({ kind: "change", entry })
    const undo = historyLabel("undo", snap.undoNext, LOCAL_AUTHOR)
    expect(undo.toLowerCase()).toContain(row.words.toLowerCase().replace(/\.$/, ""))
    expect(row.words).not.toMatch(/Claude/)
    expect(row.words).not.toMatch(/\bface\.\d/)
    expect(row.words).toMatch(/^[A-Z]/)
    expect(row.status).toEqual({ kind: "done" })
    expect(row.call).toMatchObject({ tool: "load.add", result: row.words })
    expect(row.call.args).toContain('value: "147 N"')
  })

  it("names who started a finished run and what it answered", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const cmd of BRACKET_SETUP) await c.execute(cmd, claude)
    const events: Parameters<Parameters<MockSessionClient["subscribe"]>[0]>[0][] = []
    c.subscribe((e) => void events.push(e))
    await c.execute({ cmd: "study.run" }, claude)
    const finished = events.find((e) => e.type === "run.finished")
    if (finished?.type !== "run.finished") throw new Error("no run.finished")
    const row = toolRow({
      kind: "run",
      id: "r1",
      at: new Date().toISOString(),
      by: finished.author,
      summary: finished.summary,
    })
    expect(row.author).toEqual(claude)
    expect(row.words).toMatch(/^Ran the study(: (holds|fails|yields))?$/)
    expect(row.call.tool).toBe("study.run")
    expect(row.call.result).toMatch(/trusted/i)
  })

  it("says why a run failed on the row itself", () => {
    const row = toolRow({
      kind: "run-failed",
      id: "f1",
      at: new Date().toISOString(),
      by: claude,
      error: {
        code: "MeshingFailed",
        retry: "safe",
        message: "The mesher could not mesh the fillet.",
        fix: "Refine the mesh there.",
      },
    })
    expect(row.status).toEqual({ kind: "failed", reason: "The mesher could not mesh the fillet" })
    expect(row.call.result).toBe("The mesher could not mesh the fillet. Refine the mesh there.")
  })

  it("lists every finished item kind without throwing", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const cmd of BRACKET_SETUP) await c.execute(cmd, claude)
    await c.execute({ cmd: "study.set", targetSafetyFactor: 2 }, claude)
    const moved: HistoryEntry[] = []
    c.subscribe((e) => {
      if (e.type === "study.changed" && e.reason !== "open") moved.push(...e.entries)
    })
    await c.execute({ cmd: "history.undo" }, claude)
    const read = await c.snapshot()
    if (!read.ok) throw new Error(read.error.message)
    const snap = read.snapshot as StudySnapshot
    expect(moved).toHaveLength(1)
    const rows = activityItems(snap.history, [
      { kind: "run-cancelled", id: "c1", at: snap.history[0]?.at ?? "", by: claude },
      { kind: "report-shown", id: "p1", at: snap.history[0]?.at ?? "", by: claude },
      { kind: "moved", id: "m1", at: snap.history[0]?.at ?? "", direction: "open" },
      {
        kind: "moved",
        id: "m2",
        at: snap.history[0]?.at ?? "",
        direction: "undo",
        by: claude,
        entries: moved,
      },
    ]).map(toolRow)
    for (const r of rows) expect(r.words).not.toBe("")
    expect(rows.find((r) => r.id === "m2")?.words).toMatch(/^Undid /)
  })
})

describe("a call's arguments", () => {
  it("are one line without the command, long lists and values cut", () => {
    expect(compactArgs({ cmd: "study.run" })).toBeNull()
    const faces = Array.from({ length: 9 }, (_, i) => `face.${i}`)
    const named = { cmd: "selection.name", name: "x".repeat(200), target: faces }
    const args = compactArgs(named)
    expect(args).toContain("+5 more]")
    expect(args).toContain("…")
    expect(args?.length).toBeLessThan(200)
  })
})

describe("a run going", () => {
  it("is its stages: those before done, its own with how far into it, the rest to come", () => {
    expect(runSteps(progressOf("solving", 0.41))).toEqual([
      { stage: "meshing", state: "done", percent: null },
      { stage: "solving", state: "now", percent: 41 },
      { stage: "checking-singularities", state: "next", percent: null },
      { stage: "post", state: "next", percent: null },
    ])
    expect(runSteps(null)[0]).toMatchObject({ stage: "meshing", state: "now", percent: 0 })
  })

  it("is the feed's running row, with steps only for jobs that have stages", () => {
    const at = new Date().toISOString()
    const run = runningRow({
      kind: "run",
      by: claude,
      startedAt: at,
      progress: progressOf("meshing", 0.5),
    })
    expect(run).toMatchObject({ words: "Running the study", status: { kind: "running" } })
    expect(run.steps).toHaveLength(4)
    expect(run.call.result).toBe("Meshing, 15%")
    expect(runningRow({ kind: "import", by: null, startedAt: at, progress: null }).steps).toBeNull()
  })
})
