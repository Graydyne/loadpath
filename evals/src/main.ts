import { mkdir } from "node:fs/promises"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { Result } from "effect"
import { claudeRunner, runTask } from "./runner.ts"
import { loadTasks } from "./task.ts"

const HELP = `Usage: pnpm --filter @loadpath/evals eval [--task <id> ...] [--model <model>] [--out <dir>]

Run the Loadpath agent evals: each task starts Claude Code (claude -p) with only the Loadpath MCP
server (loadpath mcp --headless) in a fresh folder holding the task's part, then checks the final
study and the answer. Costs real model calls. Results go to <out>/<task>/result.json.`

const main = async (): Promise<number> => {
  let args
  try {
    args = parseArgs({
      options: {
        task: { type: "string", multiple: true },
        model: { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    })
  } catch (error) {
    process.stderr.write(
      `error: ${error instanceof Error ? error.message : String(error)}\n\n${HELP}\n`,
    )
    return 2
  }
  if (args.values.help === true) {
    process.stdout.write(`${HELP}\n`)
    return 0
  }
  const loaded = await loadTasks()
  if (Result.isFailure(loaded)) {
    process.stderr.write(`error: ${loaded.failure}\n`)
    return 2
  }
  const wanted = args.values.task
  const tasks =
    wanted === undefined ? loaded.success : loaded.success.filter((t) => wanted.includes(t.id))
  const unknown = (wanted ?? []).filter((id) => !loaded.success.some((t) => t.id === id))
  if (unknown.length > 0) {
    process.stderr.write(
      `error: no task ${unknown.join(", ")}. Tasks: ${loaded.success.map((t) => t.id).join(", ")}\n`,
    )
    return 2
  }
  const outDir = resolve(
    args.values.out ?? join("eval-runs", new Date().toISOString().replaceAll(":", "-")),
  )
  await mkdir(outDir, { recursive: true })
  const runner = claudeRunner(args.values.model === undefined ? {} : { model: args.values.model })
  let passed = 0
  for (const task of tasks) {
    process.stderr.write(`${task.id}: running...\n`)
    const result = await runTask(task, runner, outDir)
    if (result.ok) passed += 1
    const errors = result.toolCalls.filter((c) => c.isError).length
    const tokens =
      result.usage === null
        ? "?"
        : result.usage.input + result.usage.cacheCreation + result.usage.cacheRead
    process.stdout.write(
      `${result.ok ? "PASS" : "FAIL"} ${task.id} (${result.seconds} s, ${result.turns ?? "?"} turns, ${result.toolCalls.length} tool calls, ${errors} tool errors, ${tokens} input tokens, $${result.costUsd ?? "?"})\n`,
    )
    if (result.error !== null) process.stdout.write(`  error: ${result.error}\n`)
    for (const o of result.outcomes.filter((x) => !x.ok))
      process.stdout.write(`  ${o.check.kind}: ${o.detail}\n`)
  }
  process.stdout.write(`${passed}/${tasks.length} tasks passed. Details in ${outDir}\n`)
  return passed === tasks.length ? 0 : 1
}

process.exitCode = await main()
