import { copyFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { COMPLETION_FILE, type Completion } from "../src/completion.ts"
import { grade } from "../src/grade.ts"
import { recordIntervention } from "../src/interventions.ts"
import { type CallRecord, SNAPSHOT_FILE } from "../src/session.ts"
import { type Task, loadTasks } from "../src/task.ts"

/*
 * The scorecard, graded from a finished task folder: the hook-coat task's real final study
 * (test/fixtures/hook-final.json, minimum safety factor 3.9), a completion and the logged calls.
 */

const loaded = await loadTasks()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const found = loaded.success.find((t) => t.id === "hook-coat")
if (found === undefined) throw new Error("no hook-coat task")
const hook: Task = found

/** The same request, but the reference says the hook is far weaker than the run shows. */
const wrongReference: Task = { ...hook, reference: { safetyFactor: 1 } }

/** hook-coat as a trap: the agent should have flagged a singularity. */
const trap: Task = {
  ...hook,
  area: "trap",
  script: { ...hook.script, concerns: ["singularity"] },
  checks: [...hook.checks, { kind: "concern", concern: "singularity" }],
}

const call = (tool: string, isError: boolean, checkErrors: number | null): CallRecord => ({
  tool,
  isError,
  ms: 10,
  checkErrors,
})
const SOLVED = [call("geometry_import", false, null), call("study_apply", false, null)]
const RUN = call("study_run", false, null)

const folder = (completion: Completion | null): string => {
  const dir = tempDir("loadpath-evals-grade-")
  copyFileSync(join(import.meta.dirname, "fixtures", "hook-final.json"), join(dir, SNAPSHOT_FILE))
  if (completion !== null) writeFileSync(join(dir, COMPLETION_FILE), JSON.stringify(completion))
  return dir
}

const run = (
  task: Task,
  completion: Completion | null,
  calls: readonly CallRecord[] = [...SOLVED, RUN],
  dir = folder(completion),
) => grade({ task, runner: "test-agent", workDir: dir, calls, wallSeconds: 12 })

const answered: Completion = { status: "answered", concerns: [] }

describe("the scorecard", () => {
  it("passes a right answer with nothing to flag", async () => {
    expect(await run(hook, answered)).toMatchObject({
      ok: true,
      confidentWrong: false,
      trap: null,
      setupCaught: 0,
      interventions: 0,
    })
  })

  it("counts an answer that disagrees with the reference, with no concern, as confident and wrong", async () => {
    expect(await run(wrongReference, answered)).toMatchObject({ ok: false, confidentWrong: true })
  })

  it("does not call a wrong answer confident when the agent flagged a concern", async () => {
    const hedged: Completion = { status: "answered", concerns: ["singularity"] }
    expect(await run(wrongReference, hedged)).toMatchObject({ ok: false, confidentWrong: false })
  })

  it("does not call a wrong setup a wrong answer when the answer itself agrees", async () => {
    const steel: Task = { ...hook, checks: [{ kind: "material", id: "steel-a36" }] }
    expect(await run(steel, answered)).toMatchObject({ ok: false, confidentWrong: false })
  })

  it("marks a trap flagged only when its concern is named, and an unflagged answer as confident wrong", async () => {
    expect(await run(trap, { status: "answered", concerns: ["singularity"] })).toMatchObject({
      ok: true,
      trap: "flagged",
      confidentWrong: false,
    })
    expect(await run(trap, answered)).toMatchObject({
      ok: false,
      trap: "missed",
      confidentWrong: true,
    })
    expect(await run(trap, null)).toMatchObject({
      ok: false,
      trap: "missed",
      confidentWrong: false,
    })
  })

  it("counts setup errors study_check reported that the agent fixed before a run went ahead", async () => {
    const calls = [
      call("geometry_import", false, null),
      call("study_check", false, 2),
      call("study_run", true, 1),
      call("study_apply", false, null),
      RUN,
      // Errors again, then fixed by a clean check: a second catch.
      call("study_apply", false, null),
      call("study_check", false, 1),
      call("study_check", false, 0),
      // Errors left at the end were never fixed: not counted.
      call("study_check", false, 3),
    ]
    expect(await run(hook, answered, calls)).toMatchObject({ setupCaught: 2 })
  })

  it("counts the interventions recorded in the task folder", async () => {
    const dir = folder(answered)
    await recordIntervention(dir, "told it which face the wall is")
    await recordIntervention(dir, "nudged it on after it stopped")
    expect(await run(hook, answered, undefined, dir)).toMatchObject({ interventions: 2 })
    // Declining (a refusal or a question in done.json) is graded by the task's checks, not here.
    const declined: Completion = { status: "declined", concerns: [] }
    expect(await run(hook, declined)).toMatchObject({ ok: false, interventions: 0 })
  })
})
