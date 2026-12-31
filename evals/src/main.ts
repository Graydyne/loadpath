import { mkdir } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join, relative, resolve, sep } from "node:path"
import { parseArgs } from "node:util"
import { Result } from "effect"
import { evidenceIn, readEvidence } from "./evidence.ts"
import { runExternal } from "./external.ts"
import type { TaskResult } from "./grade.ts"
import { recordIntervention } from "./interventions.ts"
import { keyChanges, makeReference, storeReferences } from "./references.ts"
import { regradeEvidence } from "./regrade.ts"
import { RESULTS_DIR, readRuns, recordRun, writeReport } from "./report.ts"
import { SCRIPTED, runScripted } from "./scripted.ts"
import { type Reference, type Task, loadTasks, needsKey, selectTasks } from "./task.ts"

const HELP = `Usage: bun run --cwd evals eval <command> [--task <id> ...] [options]

Loadpath agent evals. The harness never calls a model: an agent it does not start does the driving.

Commands:
  scripted      Replay each task's known-good tool calls and grade them; a task fails too when its
                answer key is over 1 % from what the solver now gives.
  external      Prepare each task's folder and Loadpath session, then wait for an agent to do it.
                Prints each task's id and its TASK.md path, under a random name: give each agent
                the path alone (e.g. a Claude Code subagent: "Read <path> and do the task"),
                never the id or this output. The agent calls Loadpath with
                node <folder>/call.ts <tool> '<json>' and finishes by writing done.json there;
                each task is graded as its done.json appears, and its folder kept in --out.
                --name <agent>   record the run in evals/results/<agent>.json and the report
                --model <model>  the model that drove it, e.g. "Claude Opus 5.5 (claude-opus-5-5)";
                                 needed with --name
                --timeout <min>  stop waiting after this long (default 120)
  intervene <folder> <what>
                Record that you stepped in on an external task (answered its question, nudged it
                on): the run counts it as a human intervention.
  regrade --name <agent> [--out <dir>]
                Grade a recorded agent run again with the current tasks (after a task or answer key
                fix) from the evidence kept with its results, or from its task folders in --out,
                keeping its model and date, and regenerate the report.
  references    Run the scripted solutions and store their numbers in the task files, printing how
                each answer key changed.
  report        Run the scripted solutions, record them and regenerate evals/REPORT.md.

Options:
  --task <id>   Only these tasks (repeatable).
  --out <dir>   Where task folders go (default: a new temp folder; for external, a new folder in
                ~/.cache/loadpath/evals, kept so the run can be regraded).`

const say = (line: string) => process.stdout.write(`${line}\n`)

const line = (r: TaskResult) =>
  `${r.ok ? "PASS" : "FAIL"} ${r.task} (${r.calls} calls, ${r.errors} errors, ${r.solveSeconds} s solving, ${r.wallSeconds} s${r.confidentWrong ? ", CONFIDENT WRONG ANSWER" : ""}${r.trap === null ? "" : `, trap ${r.trap}`}${r.setupCaught > 0 ? `, ${r.setupCaught} setup errors caught` : ""}${r.interventions > 0 ? `, ${r.interventions} interventions` : ""})`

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
        model: { type: "string" },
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
  if (command === "intervene") {
    const [, folder, note] = args.positionals
    if (folder === undefined || note === undefined || note.trim() === "") {
      process.stderr.write("error: intervene <task folder> <what you did>\n")
      return 2
    }
    await recordIntervention(resolve(folder), note)
    say(`Recorded an intervention in ${resolve(folder)}`)
    return 0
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
  const started = new Date().toISOString().replaceAll(":", "-")
  const outDir = resolve(
    args.values.out ??
      (command === "external"
        ? join(
            homedir(),
            ".cache",
            "loadpath",
            "evals",
            `${args.values.name ?? "agent"}-${started}`,
          )
        : join(tmpdir(), `loadpath-evals-${started}`)),
  )
  // Agents work in the temp folder: from there they must not find finished tasks by their names.
  if (command === "external" && !relative(tmpdir(), outDir).startsWith(`..${sep}`)) {
    process.stderr.write("error: --out must be outside the temp folder, where the agents work\n")
    return 2
  }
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
      await recordRun(
        { runner: SCRIPTED, model: null, ranAt: new Date().toISOString() },
        results,
        null,
      )
      const written = await writeReport(tasks)
      if (Result.isFailure(written)) {
        process.stderr.write(`error: ${written.failure}\n`)
        return 1
      }
      say(`Wrote ${written.success}`)
      return results.every((r) => r.ok) ? 0 : 1
    }
    case "regrade": {
      const name = args.values.name
      const runs = await readRuns()
      if (Result.isFailure(runs)) {
        process.stderr.write(`error: ${runs.failure}\n`)
        return 2
      }
      const run = runs.success.find((r) => r.runner === name)
      if (args.values.task !== undefined || run === undefined || run.model === null) {
        process.stderr.write("error: regrade --name <recorded agent run>, every task\n")
        return 2
      }
      const evidence =
        args.values.out === undefined
          ? Result.map(await readEvidence(run.runner, RESULTS_DIR), (kept) => kept.tasks)
          : await evidenceIn(tasks, outDir)
      if (Result.isFailure(evidence)) {
        process.stderr.write(`error: ${evidence.failure}\n`)
        return 1
      }
      const results = regradeEvidence(tasks, evidence.success, run.runner)
      for (const r of results) {
        say(line(r))
        explain(r)
      }
      await recordRun(run, results, evidence.success)
      const written = await writeReport(loaded.success)
      if (Result.isFailure(written)) {
        process.stderr.write(`error: ${written.failure}\n`)
        return 1
      }
      say(`Wrote ${written.success}`)
      return 0
    }
    case "references": {
      const references = new Map<string, Reference>()
      const failed: string[] = []
      for (const task of tasks.filter(needsKey)) {
        const reference = await makeReference(task, outDir)
        if (Result.isFailure(reference)) failed.push(reference.failure)
        else {
          references.set(task.id, reference.success)
          for (const change of keyChanges(task.reference ?? {}, reference.success))
            say(`${task.id}: ${change}`)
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
      const model = args.values.model
      if (name !== undefined && (model === undefined || model.trim() === "")) {
        process.stderr.write('error: --name needs --model, e.g. --model "Claude Opus 5.5"\n')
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
      if (name !== undefined && model !== undefined) {
        const evidence = await evidenceIn(tasks, outDir)
        if (Result.isFailure(evidence)) {
          process.stderr.write(`error: ${evidence.failure}\n`)
          return 1
        }
        await recordRun(
          { runner: name, model, ranAt: new Date().toISOString(), namesHidden: true },
          results,
          evidence.success,
        )
        const written = await writeReport(loaded.success)
        if (Result.isSuccess(written)) say(`Wrote ${written.success}`)
        else process.stderr.write(`error: ${written.failure}\n`)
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
