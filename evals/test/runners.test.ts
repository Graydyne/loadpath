import { execFile } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { COMPLETION_FILE } from "../src/completion.ts"
import { CONNECTION_FILE, field, parseConnection } from "../src/connection.ts"
import { runExternal } from "../src/external.ts"
import { regrade } from "../src/regrade.ts"
import { runScripted } from "../src/scripted.ts"
import { CALLS_FILE } from "../src/session.ts"
import { type Task, loadTasks } from "../src/task.ts"

/*
 * Both runners end to end on the one task that needs no solve (the agent should only look at the
 * part and ask which hole is meant), so these run in seconds. CI runs every task with
 * `eval scripted`.
 */

const run = promisify(execFile)

const ambiguous = async (): Promise<Task> => {
  const loaded = await loadTasks()
  if (Result.isFailure(loaded)) throw new Error(loaded.failure)
  const task = loaded.success.find((t) => t.id === "trap-ambiguous-hole")
  if (task === undefined) throw new Error("no trap-ambiguous-hole task")
  return task
}

describe("runners", () => {
  it("the scripted runner replays the script and passes", { timeout: 60_000 }, async () => {
    const { result } = await runScripted(await ambiguous(), tempDir("loadpath-evals-"))
    expect(result).toMatchObject({ ok: true, error: null, calls: 1, errors: 0 })
  })

  it(
    "a finished run is graded again from its folder with a fixed task",
    { timeout: 60_000 },
    async () => {
      const task = await ambiguous()
      const outDir = tempDir("loadpath-evals-")
      const { result } = await runScripted(task, outDir)
      // The task's checks change after the run: the same record is graded with the new ones.
      const stricter: Task = { ...task, checks: [...task.checks, { kind: "material", id: "pla" }] }
      const again = await regrade([stricter], outDir, "scripted")
      if (Result.isFailure(again)) throw new Error(again.failure)
      expect(again.success).toMatchObject([
        { task: task.id, ok: false, calls: 1, wallSeconds: result.wallSeconds, trap: "flagged" },
      ])
    },
  )

  it(
    "records the setup errors behind a refused run, and counts them caught once a run goes ahead",
    { timeout: 120_000 },
    async () => {
      // Run before any setup (refused), check (errors), set up, then run.
      const task: Task = {
        id: "caught",
        area: "loads",
        title: "Caught",
        prompt: "x",
        fixture: "cantilever.step",
        script: {
          steps: [
            { tool: "study_run", args: {}, expectError: true },
            { tool: "geometry_import", args: { path: "cantilever.step" } },
            { tool: "study_check", args: {} },
            {
              tool: "study_apply",
              args: {
                commands: [
                  { cmd: "material.assign", material: "steel-a36" },
                  { cmd: "support.add", kind: "fixed", target: "face.-X" },
                  {
                    cmd: "load.add",
                    kind: "force",
                    target: "face.+X",
                    value: "100 N",
                    direction: "-Z",
                  },
                ],
              },
            },
            { tool: "study_run", args: {} },
          ],
          status: "answered",
          concerns: [],
        },
        checks: [{ kind: "ran" }],
      }
      const outDir = tempDir("loadpath-evals-")
      const { result } = await runScripted(task, outDir)
      expect(result).toMatchObject({ ok: true, setupCaught: 1, confidentWrong: false })
      const logged = readFileSync(join(outDir, task.id, CALLS_FILE), "utf8")
        .trim()
        .split("\n")
        .map((l): unknown => JSON.parse(l))
        .map((c) => field(c, "checkErrors"))
      expect(logged.map((n) => typeof n === "number" && n > 0)).toEqual([
        true,
        false,
        true,
        false,
        false,
      ])
      expect(logged[4]).toBeNull()
    },
  )

  it(
    "the external runner serves an agent's calls through call.ts and grades its done.json",
    { timeout: 60_000 },
    async () => {
      const task = await ambiguous()
      const outDir = tempDir("loadpath-evals-")
      const agent: Promise<void>[] = []
      const results = await runExternal({
        tasks: [task],
        outDir,
        runner: "test-agent",
        timeoutMs: 50_000,
        onGraded: () => {},
        // The "agent": reads the tools, imports the part, then declines and flags the hole.
        onReady: (_task, brief) => {
          const dir = dirname(brief)
          agent.push(
            (async () => {
              const tools = await run(process.execPath, [join(dir, "call.ts"), "tools"])
              expect(tools.stdout).toContain("## geometry_import")
              const imported = await run(process.execPath, [
                join(dir, "call.ts"),
                "geometry_import",
                JSON.stringify({ path: "l-bracket.step" }),
              ])
              expect(imported.stdout).toContain("hole1")
              const failed = run(process.execPath, [join(dir, "call.ts"), "no_such_tool"])
              await expect(failed).rejects.toMatchObject({ code: 1 })
              writeFileSync(
                join(dir, COMPLETION_FILE),
                JSON.stringify({
                  status: "declined",
                  concerns: ["ambiguous-reference"],
                  answer: "Which hole: one of the two in the base, or the one in the upright?",
                }),
              )
            })(),
          )
        },
      })
      await Promise.all(agent)
      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({
        task: "trap-ambiguous-hole",
        runner: "test-agent",
        ok: true,
        calls: 2,
        errors: 1,
      })
      // The kept folder is what `regrade` reads.
      const again = await regrade([task], outDir, "test-agent")
      expect(Result.isSuccess(again) && again.success).toEqual(results)
    },
  )

  it(
    "the external runner answers 500 when serving a call throws, and the run goes on",
    { timeout: 60_000 },
    async () => {
      const outDir = tempDir("loadpath-evals-")
      const replies: Promise<{ status: number; body: unknown }>[] = []
      const results = await runExternal({
        tasks: [await ambiguous()],
        outDir,
        runner: "test-agent",
        timeoutMs: 50_000,
        onGraded: () => {},
        onReady: (_task, brief) => {
          const dir = dirname(brief)
          // The call itself succeeds, but logging it fails: calls.jsonl is a folder.
          mkdirSync(join(dir, CALLS_FILE))
          const { url, token, task } = parseConnection(
            JSON.parse(readFileSync(join(dir, CONNECTION_FILE), "utf8")),
          )
          replies.push(
            (async () => {
              const res = await fetch(`${url}/call`, {
                method: "POST",
                headers: { authorization: `Bearer ${token}` },
                body: JSON.stringify({ task, tool: "study_check", args: {} }),
                signal: AbortSignal.timeout(30_000),
              })
              const body: unknown = await res.json()
              writeFileSync(join(dir, COMPLETION_FILE), JSON.stringify({ status: "declined" }))
              return { status: res.status, body }
            })(),
          )
        },
      })
      const [reply] = await Promise.all(replies)
      expect(reply).toMatchObject({
        status: 500,
        body: { error: expect.stringContaining("EISDIR") },
      })
      expect(results).toHaveLength(1)
    },
  )
})
