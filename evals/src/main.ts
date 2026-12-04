import { mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { Result } from "effect"
import { runExternal } from "./external.ts"
import type { TaskResult } from "./grade.ts"
import { makeReference, storeReferences } from "./references.ts"
import { recordRun, writeReport } from "./report.ts"
import { SCRIPTED, runScripted } from "./scripted.ts"
import { type Reference, type Task, loadTasks, selectTasks } from "./task.ts"

const HELP = `Usage: pnpm --filter @loadpath/evals eval <command> [--task <id> ...] [options]

Loadpath agent evals. The harness never calls a model: an agent it does not start does the driving.

Commands:
  scripted      Replay each task's known-good tool calls and grade them (CI runs this).
  external      Prepare each task's folder and Loadpath session, then wait for an agent to do it.
                Prints each task's TASK.md path: give one to each agent (e.g. a Claude Code
                subagent: "Read <path> and do the task"). The agent calls Loadpath with
                node evals/src/call.ts <folder> <tool> '<json>' and finishes by writing done.json
                there; each task is graded as its done.json appears.
                --name <agent>   record the run in evals/results/<agent>.json and the report
                --timeout <min>  stop waiting after this long (default 120)
  references    Run the scripted solutions and store their numbers in the task files.
  report        Run the scripted solutions, record them and regenerate evals/REPORT.md.

Options:
  --task <id>   Only these tasks (repeatable).
  --out <dir>   Where task folders go (default: a new temp folder).`

const say = (line: string) => process.stdout.write(`${line}\n`)

const line = (r: TaskResult) =>
  `${r.ok ? "PASS" : "FAIL"} ${r.task} (${r.calls} calls, ${r.errors} errors, ${r.solveSeconds} s solving, ${r.wallSeconds} s)`

const explain = (r: TaskResult) => {
  if (r.error !== null) say(`  error: ${r.error}`)
  for (const o of r.outcomes.filter((x) => !x.ok)) say(`  ${o.check.kind}: ${o.detail}`)
}

const scripted = async (tasks: readonly Task[], outDir: string): Promise<TaskResult[]> => {
  const results: TaskResult[] = []
  for (const task of tasks) {
    const { result } = await runScripted(task, outDir)
    say(line(result))
    explain(result)
    results.push(result)
  }
  return results
}

const main = async (): Promise<number> => {
  let args
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        task: { type: "string", multiple: true },
        out: { type: "string" },
        name: { type: "string" },
        timeout: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    })
  } catch (error) {
    process.stderr.write(
      `error: ${error instanceof Error ? error.message : String(error)}\n\n${HELP}\n`,
    )
    return 2
  }
  const command = args.positionals[0]
  if (args.values.help === true || command === undefined) {
    say(HELP)
    return command === undefined && args.values.help !== true ? 2 : 0
  }
  const loaded = await loadTasks()
  if (Result.isFailure(loaded)) {
    process.stderr.write(`error: ${loaded.failure}\n`)
    return 2
  }
  const selected = selectTasks(loaded.success, args.values.task)
  if (Result.isFailure(selected)) {
    process.stderr.write(`error: ${selected.failure}\n`)
    return 2
  }
  const tasks = selected.success
  const outDir = resolve(
    args.values.out ??
      join(tmpdir(), `loadpath-evals-${new Date().toISOString().replaceAll(":", "-")}`),
  )
  await mkdir(outDir, { recursive: true })
  say(`Task folders in ${outDir}`)

  switch (command) {
    case "scripted": {
      const results = await scripted(tasks, outDir)
      const passed = results.filter((r) => r.ok).length
      say(`${passed}/${results.length} tasks passed.`)
      return passed === results.length ? 0 : 1
    }
    case "report": {
      if (args.values.task !== undefined) {
        process.stderr.write("error: report runs every task; drop --task\n")
        return 2
      }
      const results = await scripted(tasks, outDir)
      await recordRun(SCRIPTED, results)
      const written = await writeReport(tasks)
      if (Result.isFailure(written)) {
        process.stderr.write(`error: ${written.failure}\n`)
        return 1
      }
      say(`Wrote ${written.success}`)
      return results.every((r) => r.ok) ? 0 : 1
    }
    case "references": {
      const references = new Map<string, Reference>()
      const failed: string[] = []
      for (const task of tasks) {
        const reference = await makeReference(task, outDir)
        if (Result.isFailure(reference)) failed.push(reference.failure)
        else {
          references.set(task.id, reference.success)
          say(`${task.id}: ${JSON.stringify(reference.success)}`)
        }
      }
      await storeReferences(references)
      for (const f of failed) say(`FAILED ${f}`)
      return failed.length === 0 ? 0 : 1
    }
    case "external": {
      const name = args.values.name
      if (name !== undefined && !/^[a-z0-9-]+$/.test(name)) {
        process.stderr.write("error: --name is lower-case letters, digits and dashes\n")
        return 2
      }
      const minutes = Number(args.values.timeout ?? 120)
      if (!(minutes > 0)) {
        process.stderr.write("error: --timeout is a number of minutes\n")
        return 2
      }
      const results = await runExternal({
        tasks,
        outDir,
        runner: name ?? "external-agent",
        timeoutMs: minutes * 60_000,
        onReady: (task, brief) => say(`READY ${task.id} ${brief}`),
        onGraded: (r) => {
          say(line(r))
          explain(r)
        },
      })
      if (name !== undefined) {
        await recordRun(name, results)
        const written = await writeReport(loaded.success)
        if (Result.isSuccess(written)) say(`Wrote ${written.success}`)
      }
      const passed = results.filter((r) => r.ok).length
      say(`${passed}/${results.length} tasks passed.`)
      return passed === results.length ? 0 : 1
    }
    default:
      process.stderr.write(`error: no command "${command}"\n\n${HELP}\n`)
      return 2
  }
}

process.exitCode = await main()
