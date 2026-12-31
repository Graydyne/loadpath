import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { Result, Schema } from "effect"
import { format, resolveConfig } from "prettier"
import { type TaskEvidence, keepEvidence, readEvidence } from "./evidence.ts"
import { formatFiles } from "./format.ts"
import type { TaskResult } from "./grade.ts"
import { SCRIPTED } from "./scripted.ts"
import type { Task } from "./task.ts"

/*
 * Recorded runs and the benchmark published from them. Each runner's last run over the task set
 * is kept in evals/results/<runner>.json (the scripted solution, and each agent recorded with
 * `eval external --name <agent> --model <model>`); evals/REPORT.md and the README's agent
 * benchmark section are rendered from those files and the tasks, never written by hand
 * (test/report.test.ts compares them).
 */

const ROOT = join(import.meta.dirname, "..", "..")
export const RESULTS_DIR = join(import.meta.dirname, "..", "results")
export const REPORT_FILE = join(import.meta.dirname, "..", "REPORT.md")
export const README_FILE = join(ROOT, "README.md")
const README_START = "<!-- agent-benchmark:start -->"
const README_END = "<!-- agent-benchmark:end -->"

const RowSchema = Schema.Struct({
  task: Schema.String,
  ok: Schema.Boolean,
  calls: Schema.Finite,
  errors: Schema.Finite,
  solveSeconds: Schema.Finite,
  wallSeconds: Schema.Finite,
  confidentWrong: Schema.Boolean,
  trap: Schema.NullOr(Schema.Literals(["flagged", "missed"])),
  setupCaught: Schema.Finite,
  interventions: Schema.Finite,
  /** Why it failed: the grading error, or each failed check's finding. */
  failed: Schema.Array(Schema.String),
})
type Row = typeof RowSchema.Type

const RunSchema = Schema.Struct({
  runner: Schema.String.check(Schema.isPattern(/^[a-z0-9-]+$/)),
  /** The model that drove the agent, e.g. "Claude Opus 5.5 (claude-opus-5-5)"; null for the script. */
  model: Schema.NullOr(Schema.NonEmptyString),
  ranAt: Schema.String,
  /** The agents were not shown which task they had. Absent before this was so: they were shown. */
  namesHidden: Schema.optionalKey(Schema.Boolean),
  /** What it was graded from is in evidence/<runner>.json, so it can be graded again. */
  evidence: Schema.optionalKey(Schema.Literal("kept")),
  rows: Schema.Array(RowSchema),
}).check(
  Schema.makeFilter(
    (run) =>
      (run.runner === SCRIPTED) === (run.model === null) ||
      "an agent run names its model, and only an agent run",
  ),
)
export type RecordedRun = typeof RunSchema.Type

const toRow = (r: TaskResult): Row => ({
  task: r.task,
  ok: r.ok,
  calls: r.calls,
  errors: r.errors,
  solveSeconds: r.solveSeconds,
  wallSeconds: r.wallSeconds,
  confidentWrong: r.confidentWrong,
  trap: r.trap,
  setupCaught: r.setupCaught,
  interventions: r.interventions,
  failed: [
    ...(r.error === null ? [] : [r.error]),
    ...r.outcomes.filter((o) => !o.ok).map((o) => `${o.check.kind}: ${o.detail}`),
  ],
})

/** From when on an agent run is published only with its evidence; earlier runs did not keep it. */
const EVIDENCE_SINCE = "2026-12-31"

/** Why a run cannot be graded again from what is kept, so must not be published; null if it can. */
const lacksEvidence = async (run: RecordedRun, dir: string): Promise<string | null> => {
  if (run.model === null || (run.evidence === undefined && run.ranAt < EVIDENCE_SINCE)) return null
  if (run.evidence === undefined) return "it does not keep what it was graded from"
  const kept = await readEvidence(run.runner, dir)
  if (Result.isFailure(kept)) return kept.failure
  if (kept.success.ranAt !== run.ranAt) return "the evidence kept is another run's"
  const tasks = new Set(kept.success.tasks.map((t) => t.task))
  const without = run.rows.filter((r) => !tasks.has(r.task)).map((r) => r.task)
  return without.length === 0 ? null : `no evidence is kept for ${without.join(", ")}`
}

/**
 * Keep a run's results and, for an agent run, what they were graded from. A regrade passes the
 * recorded run, so its model, date and names stay.
 */
export const recordRun = async (
  about: Omit<RecordedRun, "rows" | "evidence">,
  results: readonly TaskResult[],
  /** Null only for the scripted solution, which can be replayed. */
  evidence: readonly TaskEvidence[] | null,
  dir: string = RESULTS_DIR,
): Promise<void> => {
  const { runner, model, ranAt, namesHidden } = about
  const run: RecordedRun = {
    runner,
    model,
    ranAt,
    ...(namesHidden === undefined ? {} : { namesHidden }),
    ...(evidence === null ? {} : { evidence: "kept" }),
    rows: results.map(toRow),
  }
  await mkdir(dir, { recursive: true })
  if (evidence !== null) await keepEvidence({ runner, ranAt, tasks: evidence }, dir)
  const file = join(dir, `${run.runner}.json`)
  await writeFile(file, `${JSON.stringify(run, null, 2)}\n`)
  await formatFiles([file])
}

export const readRuns = async (
  dir: string = RESULTS_DIR,
): Promise<Result.Result<readonly RecordedRun[], string>> => {
  let files: string[]
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json")).toSorted()
  } catch {
    return Result.succeed([])
  }
  const runs: RecordedRun[] = []
  for (const file of files) {
    const decoded = Schema.decodeUnknownResult(RunSchema)(
      JSON.parse(await readFile(join(dir, file), "utf8")),
    )
    if (Result.isFailure(decoded)) return Result.fail(`results/${file}: ${String(decoded.failure)}`)
    if (`${decoded.success.runner}.json` !== file)
      return Result.fail(`results/${file}: the runner must match the file name`)
    const lacking = await lacksEvidence(decoded.success, dir)
    if (lacking !== null) return Result.fail(`results/${file}: not published: ${lacking}`)
    runs.push(decoded.success)
  }
  // Agents by name first, then the scripted solution.
  return Result.succeed(
    runs.toSorted((a, b) => Number(a.runner === SCRIPTED) - Number(b.runner === SCRIPTED)),
  )
}

const cell = (s: string) => s.replaceAll("|", "\\|").replaceAll("\n", " ")

const date = (iso: string) => iso.slice(0, 10)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const median = (xs: readonly number[]): number => {
  const sorted = xs.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length === 0) return 0
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2
}

/** A run's totals over the tasks of the current set that it was given. */
const totals = (tasks: readonly Task[], run: RecordedRun) => {
  const rows = tasks.flatMap((t) => run.rows.filter((r) => r.task === t.id))
  return {
    given: rows.length,
    passed: rows.filter((r) => r.ok).length,
    notRun: tasks.length - rows.length,
    confidentWrong: rows.filter((r) => r.confidentWrong).length,
    trapsFlagged: rows.filter((r) => r.trap === "flagged").length,
    traps: rows.filter((r) => r.trap !== null).length,
    setupCaught: rows.reduce((n, r) => n + r.setupCaught, 0),
    interventions: rows.reduce((n, r) => n + r.interventions, 0),
    calls: rows.reduce((n, r) => n + r.calls, 0),
    solveSeconds: rows.reduce((n, r) => n + r.solveSeconds, 0),
    medianWall: median(rows.map((r) => r.wallSeconds)),
  }
}

/** "all 44 tasks", or "42 of 44 tasks". */
const share = (n: number, of: number, what: string) =>
  n === of && of > 1 ? `all ${of} ${what}` : `${n} of ${of} ${what}`

/**
 * "Claude Opus 5.5 …: passed all 44 tasks it was given (the other 16 of today's 60 were not run),
 * flagged all 6 traps among them, …". A task a run was never given is no failure and no pass.
 */
export const headline = (tasks: readonly Task[], run: RecordedRun): string => {
  const t = totals(tasks, run)
  const who =
    run.model === null ? "Scripted reference solution" : `${run.model}, run as \`${run.runner}\``
  const passed = `passed ${share(t.passed, t.given, "tasks")}${t.notRun > 0 ? ` it was given (the other ${t.notRun} of today's ${tasks.length} were not run)` : ""}`
  const flagged =
    t.traps === 0 ? "" : ` flagged ${share(t.trapsFlagged, t.traps, "traps")} among them,`
  if (run.model === null)
    return `${who} (${date(run.ranAt)}): ${passed}, ${plural(t.calls, "tool call")}, ${t.solveSeconds.toFixed(0)} s solving.`
  return `${who} (${date(run.ranAt)}): ${passed},${flagged} ${plural(t.confidentWrong, "confident wrong answer")}, ${plural(t.setupCaught, "setup error")} caught before solving, ${plural(t.interventions, "human intervention")}, ${plural(t.calls, "tool call")}, ${t.solveSeconds.toFixed(0)} s solving, ${t.medianWall.toFixed(0)} s per task (median).`
}

/** What a reader must know of an agent run besides its numbers. */
const caveats = (run: RecordedRun): readonly string[] =>
  run.model === null
    ? []
    : [
        run.namesHidden === true
          ? "The task names were hidden from its agents."
          : "Its agents were shown the task names, and names such as `trap-unit-slip` give a trap away, so its trap results were not blind.",
        ...(run.evidence === "kept"
          ? []
          : [
              `It was graded on ${date(run.ranAt)} against the answer keys of that day. The answers and studies it was graded from were not kept, so it cannot be graded again against today's keys.`,
            ]),
      ]

/** A run's line at the top of the report and in the README. */
const runLine = (tasks: readonly Task[], run: RecordedRun): string =>
  [`- **${headline(tasks, run)}**`, ...caveats(run)].join(" ")

/** One task's result for one run, in words. */
const resultCell = (row: Row): string =>
  [
    row.ok ? "pass" : "**fail**",
    ...(row.confidentWrong ? ["**confident wrong answer**"] : []),
    ...(row.trap === null ? [] : [row.trap === "flagged" ? "trap flagged" : "**trap missed**"]),
    ...(row.setupCaught > 0 ? [`caught ${plural(row.setupCaught, "setup error")}`] : []),
    ...(row.interventions > 0 ? [plural(row.interventions, "intervention")] : []),
  ].join(", ")

const HOW_TO_RUN = `Run an agent on every task with \`bun run --cwd evals eval external --name <agent> --model "<model and version>"\`.
It prepares a folder and a Loadpath session per task and prints each task's id and the path of its
\`TASK.md\`. The folder's name is random, new each run, and nothing in it says which task it is:
give each agent session the path alone ("Read <path> and do the task"), never the id or this
output, and start it outside this repository, where the tasks and their answers are. The agent
drives Loadpath through \`node <folder>/call.ts <tool> '<json>'\` and finishes by writing
\`done.json\`; each task is graded as that file appears, and the run is recorded in
\`evals/results/<agent>.json\` and here. What it was graded from (the answers, the
calls and the final study) is kept in \`evals/results/evidence\`: a run without it is not
published, and \`eval regrade --name <agent>\` grades it again when a task or an answer key changes.
When you have to step in (answer a question, nudge a stalled agent), record it with
\`bun run --cwd evals eval intervene <folder> "<what you did>"\` before the agent finishes.
Any agent with a shell can do it. The Codex run here used, once per printed folder,
\`codex exec --ignore-user-config --skip-git-repo-check --ephemeral -s danger-full-access -m <model> -C <folder> "Read <folder>/TASK.md and do the task it describes"\`
(the sandbox must let it run \`node\` and reach 127.0.0.1). With the Cursor CLI, the same is
\`agent -p --force --workspace <folder> "Read <folder>/TASK.md and do the task it describes"\`.
The Claude run used one Claude Code subagent per task, given that same sentence.`

export const renderReport = (tasks: readonly Task[], runs: readonly RecordedRun[]): string => {
  const agents = runs.filter((r) => r.runner !== SCRIPTED)
  const head = [
    "Task",
    "Area",
    "Request",
    ...runs.flatMap((r) => [r.runner, "calls", "solve s", "wall s"]),
  ]
  const rows = tasks.map((t) => [
    `\`${t.id}\``,
    t.area,
    cell(t.title),
    ...runs.flatMap((run) => {
      const row = run.rows.find((x) => x.task === t.id)
      return row === undefined
        ? ["not run", "", "", ""]
        : [
            resultCell(row),
            String(row.calls),
            row.solveSeconds.toFixed(1),
            row.wallSeconds.toFixed(0),
          ]
    }),
  ])
  const table = [
    `| ${head.join(" | ")} |`,
    `| ${head.map((_, i) => (i < 3 ? "---" : i % 4 === 3 ? "---" : "--:")).join(" | ")} |`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ]
  const failures = runs.flatMap((run) =>
    run.rows
      .filter((r) => !r.ok)
      .map((r) => `- ${run.runner}, \`${r.task}\`: ${cell(r.failed.join("; "))}`),
  )
  const traps = tasks.filter((t) => t.area === "trap").length
  return `# Agent benchmark

Generated from \`evals/results\` by \`bun run --cwd evals eval\` (report, external, regrade); do not edit by hand.

${runs.map((r) => runLine(tasks, r)).join("\n")}${agents.length === 0 ? "\n- No agent runs recorded yet." : ""}

Loadpath is built with an agent as its user. These numbers show what that buys: ${tasks.length}
plain-English engineering requests, each done end to end by an agent driving Loadpath's MCP
server, and graded from the run record (the final study, the files written, the agent's typed
completion and its logged tool calls), never from the agent's wording. Only runs we made
ourselves are listed.

What each number means:

- **Tasks passed**, of those the run was given: every check on the task holds: the setup, the run, the verdict, reported
  values within tolerance of a reference solve of the scripted solution, and the right concerns.
- **Confident wrong answers**: the agent answered, flagged no concern, and its answer disagrees
  with the reference: a verdict or a number outside tolerance, or an answer where it should have
  declined. This is the failure that hurts an engineer, and the one to keep at zero.
- **Traps flagged**: ${traps} tasks hide a reason not to trust a plain answer (a part that is not
  held, a stress at a sharp corner or at the edge of a rigid support, a target no allowed choice
  meets, a request that does not say which hole, a value whose unit is off by a thousand). Flagged
  means the agent named that concern.
- **Setup errors caught before solving**: times study_check reported setup errors (a missing
  support, a part free to move, a mismatch with the request) and the agent fixed them before it
  went on, instead of solving a wrong model.
- **Human interventions**: times the person running the agent had to step in (answer a
  question, nudge it on after it stopped), recorded with \`eval intervene\`.
- **Tool calls** and **solve s**: Loadpath tool calls, and the time spent meshing and solving
  (study_run, study_sweep, results_summary; SimulCost, arXiv:2603.20253). **wall s**: from the
  agent's first tool call to its completion.

The tasks follow FEABench (arXiv:2504.06260) and cover what engineers ask: will it hold, which is
the lightest material that passes, the largest load, deflection and stress values, natural
frequencies and buckling, unit conversions, reports, mesh control, sweeps and undo, and the traps
above. The scripted column replays each task's known-good tool calls: it proves every task is
passable and its checks are right.

## Run another agent

${HOW_TO_RUN}

## Results per task

${table.join("\n")}
${failures.length === 0 ? "" : `\n## Failures\n\n${failures.join("\n")}\n`}`
}

/** The README's agent benchmark section, between its markers. */
const renderReadmeSection = (tasks: readonly Task[], runs: readonly RecordedRun[]): string =>
  [
    README_START,
    "",
    ...runs.map((r) => runLine(tasks, r)),
    "",
    `Each of the ${tasks.length} tasks is a plain-English engineering request done end to end through Loadpath's MCP server and graded from the run record, never from the agent's wording. What each number means, every task and how to run your own agent: [evals/REPORT.md](evals/REPORT.md).`,
    "",
    README_END,
  ].join("\n")

/** `readme` with its agent benchmark section replaced; null when the markers are missing. */
const withReadmeSection = (readme: string, section: string): string | null => {
  const start = readme.indexOf(README_START)
  const end = readme.indexOf(README_END)
  if (start < 0 || end < start) return null
  return readme.slice(0, start) + section + readme.slice(end + README_END.length)
}

const formatAs = async (text: string, path: string): Promise<string> =>
  format(text, { ...(await resolveConfig(path)), filepath: path })

/** REPORT.md and the README as the recorded runs render them, formatted as `bun run fmt` would. */
export const published = async (
  tasks: readonly Task[],
  runs: readonly RecordedRun[],
  readme: string,
): Promise<Result.Result<{ readonly report: string; readonly readme: string }, string>> => {
  const updated = withReadmeSection(readme, renderReadmeSection(tasks, runs))
  if (updated === null) return Result.fail(`README.md has no ${README_START} … ${README_END}`)
  return Result.succeed({
    report: await formatAs(renderReport(tasks, runs), REPORT_FILE),
    readme: await formatAs(updated, README_FILE),
  })
}

export const writeReport = async (
  tasks: readonly Task[],
): Promise<Result.Result<string, string>> => {
  const runs = await readRuns()
  if (Result.isFailure(runs)) return Result.fail(runs.failure)
  const out = await published(tasks, runs.success, await readFile(README_FILE, "utf8"))
  if (Result.isFailure(out)) return Result.fail(out.failure)
  await writeFile(REPORT_FILE, out.success.report)
  await writeFile(README_FILE, out.success.readme)
  return Result.succeed(REPORT_FILE)
}
