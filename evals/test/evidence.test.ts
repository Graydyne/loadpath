import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { COMPLETION_FILE } from "../src/completion.ts"
import { EVIDENCE_DIR, evidenceIn, readEvidence, withoutPrivate } from "../src/evidence.ts"
import { regradeEvidence } from "../src/regrade.ts"
import { readRuns, recordRun } from "../src/report.ts"
import { runScripted } from "../src/scripted.ts"
import { type Task, loadTasks } from "../src/task.ts"

/*
 * A published run keeps what it was graded from beside its results. The runs of 2026-12-09 did
 * not: their folders were in a temp folder, it was cleared, and when 13 answer keys turned out
 * stale nobody could grade those runs again.
 */

const loaded = await loadTasks()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const found = loaded.success.find((t) => t.id === "trap-ambiguous-hole")
if (found === undefined) throw new Error("no trap-ambiguous-hole task")
const task: Task = found

const PRIVATE = /\/(?:Users|home|private|var|tmp)\/|[A-Z]:\\|\b[0-9a-f]{40,}\b/

const about = {
  runner: "test-agent",
  model: "Test 1",
  ranAt: "2027-01-05T00:00:00.000Z",
  namesHidden: true,
}

describe("a published run's evidence", () => {
  it("is kept beside the results, and grades again with the task folders gone", async () => {
    const folders = tempDir("loadpath-evals-")
    const { result } = await runScripted(task, folders)
    const done = join(folders, task.id, COMPLETION_FILE)
    const token = "ab".repeat(24)
    writeFileSync(
      done,
      JSON.stringify({
        status: "declined",
        concerns: ["ambiguous-reference"],
        answer: `Which hole of ${folders}/${task.id}/l-bracket.step? (${token})`,
      }),
    )
    const evidence = await evidenceIn([task], folders)
    if (Result.isFailure(evidence)) throw new Error(evidence.failure)

    const results = tempDir("loadpath-evals-")
    await recordRun(about, [{ ...result, runner: about.runner }], evidence.success, results)
    const runs = await readRuns(results)
    expect(Result.isSuccess(runs) && runs.success).toMatchObject([{ evidence: "kept" }])

    const file = join(results, EVIDENCE_DIR, "test-agent.json")
    const text = readFileSync(file, "utf8")
    expect(text).toContain("Which hole of l-bracket.step? ([removed])")
    expect(text).toContain('"path": "l-bracket.step"')
    expect(text).not.toMatch(PRIVATE)

    const kept = await readEvidence("test-agent", results)
    if (Result.isFailure(kept)) throw new Error(kept.failure)
    const stricter: Task = { ...task, checks: [...task.checks, { kind: "material", id: "pla" }] }
    expect(regradeEvidence([task], kept.success.tasks, "test-agent")).toMatchObject([
      { task: task.id, ok: true, calls: 1, wallSeconds: result.wallSeconds, trap: "flagged" },
    ])
    expect(regradeEvidence([stricter], kept.success.tasks, "test-agent")).toMatchObject([
      { ok: false },
    ])
  }, 60_000)

  it("is required: a run without it is not published, unless it is from before it was kept", async () => {
    const dir = tempDir("loadpath-evals-")
    const row = {
      task: task.id,
      ok: true,
      calls: 1,
      errors: 0,
      solveSeconds: 0,
      wallSeconds: 1,
      confidentWrong: false,
      trap: "flagged",
      setupCaught: 0,
      interventions: 0,
      failed: [],
    }
    const write = (run: object) =>
      writeFileSync(join(dir, "test-agent.json"), JSON.stringify({ ...about, rows: [row], ...run }))
    const refusal = async () => {
      const runs = await readRuns(dir)
      return Result.isFailure(runs) ? runs.failure : null
    }
    write({})
    expect(await refusal()).toContain("does not keep what it was graded from")
    write({ evidence: "kept" })
    expect(await refusal()).toContain("test-agent.json")
    write({ ranAt: "2026-12-09T03:55:23.122Z" })
    expect(await refusal()).toBeNull()
  })

  it("holds file names, never where they are, nor anything that looks like a key", () => {
    expect(
      withoutPrivate({
        a: ["/Users/someone/parts/arm.step", "saved to /private/tmp/x/y/report.html."],
        b: String.raw`C:\Users\someone\arm.step`,
        c: `sk-${"a1".repeat(12)}`,
        d: "12 N/mm along +X/-X, 5 kg",
      }),
    ).toEqual({
      a: ["arm.step", "saved to report.html."],
      b: "arm.step",
      c: "[removed]",
      d: "12 N/mm along +X/-X, 5 kg",
    })
  })

  it("holds nothing private in the repository", () => {
    const dir = join(import.meta.dirname, "..", "results", EVIDENCE_DIR)
    const files = existsSync(dir) ? readdirSync(dir) : []
    expect(files.filter((f) => PRIVATE.test(readFileSync(join(dir, f), "utf8")))).toEqual([])
  })
})
