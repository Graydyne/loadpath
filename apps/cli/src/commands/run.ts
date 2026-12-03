import { readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { type ResultSummary, isRecord } from "@loadpath/contracts"
import { formatProblems, formatSummary } from "@loadpath/mcp"
import { Result } from "effect"
import { type AssertionOutcome, evaluate, measured, parseAssertions } from "../assert.ts"
import {
  type CliError,
  EXIT,
  cliError,
  defaultAuthor,
  fromToolError,
  output,
  parse,
  positiveInt,
  report,
} from "../cli.ts"
import { exec, newSession, runStudy } from "../study.ts"

export const RUN_HELP = `Usage: loadpath run <script.json> [options]

Run a script: a JSON list of Loadpath commands (the same objects the app and the MCP tools send),
in order, stopping at the first failure. Relative paths in the script resolve next to it. If the
script has no study.run and --assert is given, the study is run at the end.

Options:
  --out <file>        Save the study as a *.loadpath.json file at the end
  --assert <expr>     Check a result; repeatable. "sf>=2", "disp<=0.5mm", "vm<200MPa",
                      "quality!=red", "pass" (the verdict passes the study's criteria)
  --author <name>     Author recorded for the script's changes (default: $USER)
  --sweep-limit <n>   Largest study.sweep the script may run (default 25)
  --json              Print one JSON document instead of text
  -h, --help          Show this help

Exit codes: 0 ok, 1 a command failed or the run was refused, 2 bad arguments, 3 an --assert failed.

Example:
  loadpath run bracket.json --out bracket.loadpath.json --assert "sf>=2" --assert "disp<=0.5mm"`

type Script = readonly Readonly<Record<string, unknown>>[]

const loadScript = async (path: string): Promise<Result.Result<Script, CliError>> => {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch {
    return Result.fail(
      cliError("failed", `There is no script at ${path}.`, "Check the path.", "after-fix"),
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return Result.fail(
      cliError(
        "failed",
        `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`,
        'A script is a JSON list of commands: [{"cmd": "geometry.import", "path": "part.step"}, ...].',
        "after-fix",
      ),
    )
  }
  const list = Array.isArray(parsed) ? parsed : isRecord(parsed) ? parsed["commands"] : undefined
  if (!Array.isArray(list) || list.length === 0 || !list.every(isRecord)) {
    return Result.fail(
      cliError(
        "failed",
        `${path} does not hold a list of commands.`,
        'Write a JSON array of command objects, or {"commands": [...]}, e.g. [{"cmd": "geometry.import", "path": "part.step"}, {"cmd": "study.run"}].',
        "after-fix",
      ),
    )
  }
  return Result.succeed(list)
}

const stepLine = (cmd: string, value: unknown): string => {
  if (isRecord(value) && typeof value["sentence"] === "string") {
    return value["sentence"].replace(/^[^:]+\((human|agent)\): /, "")
  }
  if (cmd === "study.check" && Array.isArray(value))
    return formatProblems(value as Parameters<typeof formatProblems>[0])
  if (isRecord(value) && typeof value["path"] === "string") return `wrote ${value["path"]}`
  return "done"
}

export const run = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      out: { type: "string" },
      assert: { type: "string", multiple: true },
      author: { type: "string" },
      "sweep-limit": { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "run",
  )
  if (Result.isFailure(args)) return report(output(false), args.failure)
  const { values, positionals } = args.success
  const out = output(values.json === true)
  if (values.help === true) {
    process.stdout.write(`${RUN_HELP}\n`)
    return EXIT.ok
  }
  const scriptPath = positionals[0]
  if (scriptPath === undefined || positionals.length > 1) {
    return report(
      out,
      cliError(
        "usage",
        "loadpath run takes exactly one script file.",
        "Run `loadpath run --help` for the usage.",
      ),
    )
  }
  const assertions = parseAssertions(values.assert ?? [])
  if (Result.isFailure(assertions)) return report(out, assertions.failure)
  const sweepLimit = positiveInt(values["sweep-limit"], "--sweep-limit", 25)
  if (Result.isFailure(sweepLimit)) return report(out, sweepLimit.failure)
  const script = await loadScript(resolve(scriptPath))
  if (Result.isFailure(script)) return report(out, script.failure)

  const author = defaultAuthor(values.author)
  const session = newSession(dirname(resolve(scriptPath)), sweepLimit.success)
  const steps: unknown[] = []
  let summary: ResultSummary | null = null

  for (const [index, command] of script.success.entries()) {
    const cmd = String(command["cmd"] ?? "")
    if (cmd === "study.run") {
      const ran = await runStudy(session, author, out)
      if (Result.isFailure(ran)) {
        out.result({ ok: false, failed: { index, cmd, error: ran.failure }, steps })
        if (!out.json)
          report(out, fromToolError(ran.failure, `script step ${index} (study.run)`), ran.failure)
        return EXIT.failed
      }
      summary = ran.success
      steps.push({ index, cmd, ok: true })
      out.text(`[${index}] study.run\n${formatSummary(ran.success, { forAgent: false })}`)
      continue
    }
    const done = await exec(session, command, author)
    if (Result.isFailure(done)) {
      out.result({ ok: false, failed: { index, cmd, error: done.failure }, steps })
      if (!out.json) {
        process.stderr.write(
          `loadpath run: script step ${index} (${cmd}) failed; later steps did not run.\n`,
        )
        report(out, fromToolError(done.failure), done.failure)
      }
      return EXIT.failed
    }
    const line = stepLine(cmd, done.success)
    steps.push({ index, cmd, ok: true, result: line })
    out.text(`[${index}] ${cmd}: ${line}`)
  }

  if (summary === null && assertions.success.length > 0) {
    out.note("loadpath: the script has no study.run; running the study for --assert")
    const ran = await runStudy(session, author, out)
    if (Result.isFailure(ran)) {
      if (!out.json)
        return report(out, fromToolError(ran.failure, "study.run for --assert"), ran.failure)
      out.result({
        ok: false,
        failed: { index: null, cmd: "study.run", error: ran.failure },
        steps,
      })
      return EXIT.failed
    }
    summary = ran.success
    out.text(formatSummary(ran.success, { forAgent: false }))
  }

  let saved: string | null = null
  if (values.out !== undefined) {
    const save = await exec(session, { cmd: "study.save", path: resolve(values.out) }, author)
    if (Result.isFailure(save))
      return report(out, fromToolError(save.failure, "--out"), save.failure)
    saved = resolve(values.out)
    out.text(`Saved ${saved}`)
  }

  const outcomes: readonly AssertionOutcome[] =
    summary === null ? [] : assertions.success.map((a) => evaluate(a, measured(summary)))
  for (const o of outcomes)
    out.text(`${o.ok ? "assert ok  " : "assert FAIL"} ${o.assertion}: ${o.actual}`)
  const failed = outcomes.filter((o) => !o.ok).length
  out.result({ ok: failed === 0, steps, summary, assertions: outcomes, saved })
  if (failed > 0) {
    out.note(`loadpath run: ${failed} of ${outcomes.length} assertions failed.`)
    return EXIT.assertion
  }
  return EXIT.ok
}
