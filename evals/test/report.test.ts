import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  README_FILE,
  REPORT_FILE,
  type RecordedRun,
  headline,
  published,
  readRuns,
  renderReport,
} from "../src/report.ts"
import { SCRIPTED } from "../src/scripted.ts"
import { loadTasks } from "../src/task.ts"

const loaded = await loadTasks()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const all = loaded.success

const row = (task: string, ok: boolean, extra: Partial<RecordedRun["rows"][number]> = {}) => ({
  task,
  ok,
  calls: 3,
  errors: 0,
  solveSeconds: 7.25,
  wallSeconds: 40,
  confidentWrong: false,
  trap: null,
  setupCaught: 0,
  interventions: 0,
  failed: ok ? [] : ["verdict: verdict: fails"],
  ...extra,
})

describe("the report", () => {
  const trap = all.find((t) => t.area === "trap")
  const plain = all.find((t) => t.area !== "trap")
  if (trap === undefined || plain === undefined) throw new Error("need a trap and a plain task")
  const tasks = [plain, trap]
  const scripted: RecordedRun = {
    runner: SCRIPTED,
    model: null,
    ranAt: "2026-12-04T00:00:00.000Z",
    rows: [row(plain.id, true), row(trap.id, true, { trap: "flagged" })],
  }
  const agent: RecordedRun = {
    runner: "claude",
    model: "Claude Test 1",
    ranAt: "2026-12-05T00:00:00.000Z",
    rows: [
      row(plain.id, false, { confidentWrong: true, setupCaught: 1, interventions: 1 }),
      row(trap.id, true, { trap: "flagged", wallSeconds: 60 }),
    ],
  }

  it("leads with each agent's numbers in plain words", () => {
    expect(headline(tasks, agent)).toBe(
      "Claude Test 1, run as `claude` (2026-12-05): passed 1 of 2 tasks, flagged 1 of 1 traps among them, 1 confident wrong answer, 1 setup error caught before solving, 1 human intervention, 6 tool calls, 15 s solving, 50 s per task (median).",
    )
    expect(headline(tasks, scripted)).toBe(
      "Scripted reference solution (2026-12-04): passed all 2 tasks, 6 tool calls, 15 s solving.",
    )
    const md = renderReport(tasks, [agent, scripted])
    expect(md.indexOf(headline(tasks, agent))).toBeLessThan(md.indexOf("## Results per task"))
  })

  it("counts a run over the tasks and traps it was given, and says how many it was not", () => {
    const partial: RecordedRun = { ...agent, rows: [row(trap.id, true, { trap: "flagged" })] }
    expect(headline(tasks, partial)).toContain(
      "passed 1 of 1 tasks it was given (the other 1 of today's 2 were not run), flagged 1 of 1 traps among them,",
    )
    const missed: RecordedRun = { ...agent, rows: [row(plain.id, false)] }
    expect(headline(tasks, missed)).toContain("passed 0 of 1 tasks it was given")
    expect(headline(tasks, missed)).not.toContain("trap")
    expect(renderReport(tasks, [partial, scripted])).toContain("| not run |  |  |  |")
  })

  it("says each task's result in words, with its cost, and lists the failures", () => {
    const md = renderReport(tasks, [agent, scripted])
    expect(md).toContain(
      "| claude | calls | solve s | wall s | scripted | calls | solve s | wall s |",
    )
    expect(md).toContain(
      "| **fail**, **confident wrong answer**, caught 1 setup error, 1 intervention | 3 | 7.3 | 40 |",
    )
    expect(md).toContain("| pass, trap flagged | 3 | 7.3 | 60 |")
    expect(md).toContain(`- claude, \`${plain.id}\`: verdict: verdict: fails`)
  })

  it("says whether a run's agents were shown the task names, taking an old record as shown", () => {
    const shown =
      "names such as `trap-unit-slip` give a trap away, so its trap results were not blind."
    const hidden = "The task names were hidden from its agents."
    const old = renderReport(tasks, [agent, scripted])
    expect(old.split(shown)).toHaveLength(2)
    expect(old).not.toContain(hidden)
    const blind = renderReport(tasks, [{ ...agent, namesHidden: true }, scripted])
    expect(blind.split(hidden)).toHaveLength(2)
    expect(blind).not.toContain(shown)
  })

  it("says when a run cannot be graded again, because what it was graded from is gone", () => {
    const lost = "It was graded on 2026-12-05 against the answer keys of that day."
    expect(renderReport(tasks, [agent, scripted]).split(lost)).toHaveLength(2)
    expect(renderReport(tasks, [{ ...agent, evidence: "kept" }, scripted])).not.toContain(lost)
  })

  it("says so when no agent run is recorded", () => {
    expect(renderReport(tasks, [scripted])).toContain("- No agent runs recorded yet.")
  })

  it("refuses a recorded run that does not say which model drove the agent", async () => {
    const dir = tempDir("loadpath-evals-runs-")
    writeFileSync(join(dir, "claude.json"), JSON.stringify({ ...agent, model: null }))
    const runs = await readRuns(dir)
    expect(Result.isFailure(runs) && runs.failure).toContain("names its model")
  })
})

describe("the published benchmark", () => {
  it("is exactly what the recorded runs render: regenerate it with bun run --cwd evals report", async () => {
    const runs = await readRuns()
    if (Result.isFailure(runs)) throw new Error(runs.failure)
    const out = await published(all, runs.success, readFileSync(README_FILE, "utf8"))
    if (Result.isFailure(out)) throw new Error(out.failure)
    expect(readFileSync(REPORT_FILE, "utf8")).toBe(out.success.report)
    expect(readFileSync(README_FILE, "utf8")).toBe(out.success.readme)
  })

  it("is not stale: the scripted solution passes every current task, and no run names an old one", async () => {
    const runs = await readRuns()
    if (Result.isFailure(runs)) throw new Error(runs.failure)
    const ids = all.map((t) => t.id)
    const scripted = runs.success.find((r) => r.runner === SCRIPTED)
    expect(scripted?.rows.map((r) => r.task).toSorted()).toEqual(ids.toSorted())
    expect(scripted?.rows.filter((r) => !r.ok).map((r) => r.task)).toEqual([])
    for (const run of runs.success)
      for (const r of run.rows) expect(ids, `${run.runner} ran ${r.task}`).toContain(r.task)
  })
})
