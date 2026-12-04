import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type RecordedRun, renderReport } from "../src/report.ts"
import { loadTasks } from "../src/task.ts"

const row = (task: string, ok: boolean) => ({
  task,
  ok,
  calls: 3,
  errors: 0,
  solveSeconds: 7.25,
  wallSeconds: 8,
  failed: ok ? [] : ["verdict: verdict: fails"],
})

describe("the report", async () => {
  const loaded = await loadTasks()
  if (Result.isFailure(loaded)) throw new Error(loaded.failure)
  const tasks = loaded.success.slice(0, 2)
  const [first, second] = tasks.map((t) => t.id)
  if (first === undefined || second === undefined) throw new Error("need two tasks")
  const scripted: RecordedRun = {
    runner: "scripted",
    ranAt: "2026-12-04T00:00:00.000Z",
    rows: [row(first, true), row(second, true)],
  }

  it("has a row per task and leaves room for agents until one is recorded", () => {
    const md = renderReport(tasks, [scripted])
    expect(md).toContain("| Task | Area | Request | scripted | calls | solve s | agent |")
    expect(md).toContain(`| \`${first}\` |`)
    expect(md).toContain("| pass | 3 | 7.3 | not run yet |")
    expect(md).toContain("- No agent runs recorded yet.")
    expect(md).not.toContain("## Failures")
  })

  it("adds a column per recorded agent and lists its failures", () => {
    const agent: RecordedRun = {
      runner: "claude-code",
      ranAt: "2026-12-05T00:00:00.000Z",
      rows: [row(first, false)],
    }
    const md = renderReport(tasks, [scripted, agent])
    expect(md).toContain("| scripted | calls | solve s | claude-code | calls | solve s |")
    expect(md).toContain("| pass | 3 | 7.3 | **fail** | 3 | 7.3 |")
    expect(md).toContain("| pass | 3 | 7.3 | not run |  |  |")
    expect(md).toContain(`- claude-code, \`${first}\`: verdict: verdict: fails`)
    expect(md).toContain("- claude-code (2026-12-05): 0/1 passed")
  })
})
