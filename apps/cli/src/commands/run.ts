import type { Host } from "@loadpath/tools"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commandText,
  type Applied,
  type CommandInput,
  type CommandName,
  type CommandOutput,
  type Imported,
  type LoadpathError,
  RESULT_EXPORT_FILE,
  type ResultSummary,
  type StudySnapshot,
  errorReply,
  isRecord,
  loadpathError,
  metricsOf,
  isCommandName,
  parseCommand,
  quoteInput,
  standardsLine,
} from "@loadpath/contracts"
import {
  formatImported,
  formatListed,
  formatMarkups,
  formatMaterialsFound,
  formatProbe,
  formatChecked,
  formatComparison,
  formatFollow,
  formatQuery,
  formatSummary,
  formatSelectionShown,
  formatViewFocused,
  formatViewSet,
  formatIssueDraft,
  formatProjectMade,
  formatProjects,
  formatTabs,
  formatUpdate,
} from "@loadpath/text"
import { Result } from "effect"
import { type AssertionOutcome, evaluate, parseAssertions } from "../assert.ts"
import {
  EXIT,
  HEADLESS_FLAG,
  type Failure,
  scriptAuthor,
  positiveInt,
  report,
  start,
  toolFailure,
  usage,
} from "../cli.ts"
import { newStudy } from "../place.ts"
import { runStudy } from "../study.ts"

const RUN_HELP = `Usage: loadpath run <script.json> [options]

Run a script: a JSON list of Loadpath commands (the same objects the app and the MCP tools send),
in order, stopping at the first failure. Relative paths in the script resolve next to it. If the
script has no study.run and --assert is given, the study is run at the end.

It runs in the Loadpath app, opened if it is installed and not running, so the person sees the part,
the setup, the progress and the verdict. The script gets a tab of its own, named after the file and
opened behind the one in front; running the script again uses that tab again. The app keeps the
last three such tabs; one the person changes is theirs and stays. In the app the script may write
next to itself and in the folder of --out, within the folders agents are allowed, and it waits
while the person has paused agents. In CI ($CI set) and with --headless it runs in this process,
and the output says that nothing shows in the app.

Options:
  --out <file>        Save the study as a *.loadpath.json file at the end
  --assert <expr>     Check a result; repeatable. "sf>=2", "disp<=0.5mm", "vm<200MPa",
                      "quality!=red", "pass" (the verdict passes the study's criteria).
                      A comparison checks its one number; only "pass" checks the verdict,
                      which does not pass a part that moves too far to judge
  --author <name>     Name recorded for the script's changes, always marked as a script's
                      (default: "command line")
  --sweep-limit <n>   Largest study.sweep the script may run (default 25)
  --headless          Run in this process, without the app: for CI and batch work
                      (LOADPATH_HEADLESS=1 does the same for everything a script starts)
  --json              Print one JSON document (the default when stdout is not a terminal)
  --human             Print text even when stdout is not a terminal
  -h, --help          Show this help

Exit codes: 0 ok, 1 a command failed or the run was refused, 2 bad arguments, 3 an --assert failed.

Example:
  loadpath run bracket.json --out bracket.loadpath.json --assert "sf>=2" --assert "disp<=0.5mm"`

type Script = readonly Readonly<Record<string, unknown>>[]

const loadScript = async (path: string): Promise<Result.Result<Script, Failure>> => {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch {
    return Result.fail(
      toolFailure(
        loadpathError("FileNotFound", `There is no script at ${path}.`, "Check the path."),
      ),
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return Result.fail(
      toolFailure(
        loadpathError(
          "ScriptInvalid",
          `${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`,
          `A script is a JSON list of commands: [${commandText({ cmd: "geometry.import", path: "part.step" })}, ...].`,
        ),
      ),
    )
  }
  const list = Array.isArray(parsed) ? parsed : isRecord(parsed) ? parsed["commands"] : undefined
  if (!Array.isArray(list) || list.length === 0 || !list.every(isRecord)) {
    return Result.fail(
      toolFailure(
        loadpathError(
          "ScriptInvalid",
          `${path} does not hold a list of commands.`,
          `Write a JSON array of command objects, or {"commands": [...]}, e.g. [${commandText({ cmd: "geometry.import", path: "part.step" })}, ${commandText({ cmd: "study.run" })}].`,
        ),
      ),
    )
  }
  return Result.succeed(list)
}

/** What a step's line may read besides its reply: the command sent and the study after it. */
interface StepContext<K extends CommandName> {
  readonly command: CommandInput<K>
  readonly snapshot: () => StudySnapshot
}

const change = (value: Applied): string => value.change
const done = (): string => "done"
const wrote = (value: { readonly path: string }): string => `wrote ${value.path}`
const imported = (value: Imported, step: { readonly snapshot: () => StudySnapshot }): string =>
  formatImported(value, step.snapshot())

/**
 * What a step did, per command: a change says its change (never its author), a check its
 * problems, a file the path it wrote, and a look command what the MCP tool would answer, so a
 * CLI-only agent can find the names it targets. Exhaustive, so a new command must say what it
 * prints.
 */
const STEP_LINES: {
  readonly [K in CommandName]: (value: CommandOutput<K>, step: StepContext<K>) => string
} = {
  "geometry.import": imported,
  "geometry.heal": imported,
  "study.new": change,
  "selection.name": change,
  "selection.remove": change,
  "selection.confirm": change,
  "material.assign": change,
  "support.add": change,
  "load.add": change,
  "mesh.set": change,
  "mesh.refine": change,
  "study.set": change,
  "study.goal": change,
  "item.update": change,
  "item.remove": change,
  "item.suppress": change,
  "contact.set": change,
  "connector.add": change,
  "thermal.add": change,
  "shell.set": change,
  "beam.set": change,
  "body.idealise": change,
  "study.apply": (value) => value.applied.map((step) => step.change).join("; "),
  "proposal.accept": (value) => value.applied.map((step) => step.change).join("; "),
  "proposal.reject": done,
  "study.check": formatChecked,
  "study.save": wrote,
  "report.export": wrote,
  "geometry.query": (value, { command }) => formatQuery(value, command.target === undefined),
  "material.search": formatMaterialsFound,
  "study.run": done,
  "mesh.generate": (value) => value.mesh.sentence,
  "results.summary": (value) => formatSummary(value, { forAgent: false }),
  "results.probe": formatProbe,
  "results.list": formatListed,
  "results.export": (value) =>
    `wrote ${value.path} (${Math.ceil(value.bytes / 1024)} kB${value.frames === undefined ? "" : `, ${value.frames} frames`}). ${RESULT_EXPORT_FILE[value.format].opens}`,
  "results.compare": formatComparison,
  "results.render": (value) =>
    `rendered ${value.field}, ${value.view} view, ${value.width} x ${value.height}; write it to a file with loadpath render`,
  "study.sweep": done,
  "study.converge": (value) => formatSummary(value, { forAgent: false }),
  "study.open": done,
  "study.sample": (value) =>
    `copied the sample ${value.sample} to ${value.study ?? value.step} and opened it`,
  "study.copy": (value) =>
    [`wrote ${value.path} and opened it`, ...value.dropped.map((d) => `dropped ${d}`)].join("; "),
  "history.undo": done,
  "history.redo": done,
  "agents.pause": done,
  "standards.use": (value) => standardsLine(value.inForce) ?? "no company standards file found",
  "study.cancel": done,
  "study.follow": formatFollow,
  "view.focus": formatViewFocused,
  "view.set": formatViewSet,
  "selection.set": formatSelectionShown,
  "markup.add": (value) => value.change,
  "markup.list": formatMarkups,
  "markup.reply": (value) => value.change,
  "markup.resolve": (value) => value.change,
  "markup.reject": (value) => value.change,
  "markup.reopen": (value) => value.change,
  "diagnostics.report": formatIssueDraft,
  "tab.list": formatTabs,
  "tab.open": formatTabs,
  "tab.switch": formatTabs,
  "tab.close": formatTabs,
  "tab.reopen": formatTabs,
  "tab.move": formatTabs,
  "project.list": (v) => formatProjects(v),
  "project.open": formatTabs,
  "project.create": formatProjectMade,
  "project.rename": formatProjectMade,
  "project.duplicate": formatProjectMade,
  "project.delete": (v) => formatProjects(v),
  "app.update": formatUpdate,
}

/** The table's line for a step. `ran` is the reply to `command`, as the client's run types it. */
const stepLine = <K extends CommandName>(
  ran: CommandOutput<K>,
  command: CommandInput<K>,
  snapshot: () => StudySnapshot,
): string => {
  const line: (value: CommandOutput<K>, step: StepContext<K>) => string = STEP_LINES[command.cmd]
  return line(ran, { command, snapshot })
}

export const run = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    {
      out: { type: "string" },
      assert: { type: "string", multiple: true },
      author: { type: "string" },
      "sweep-limit": { type: "string" },
      ...HEADLESS_FLAG,
    },
    "run",
    RUN_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const scriptPath = positionals[0]
  if (scriptPath === undefined || positionals.length > 1) {
    return report(
      out,
      usage(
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

  const author = scriptAuthor(values.author)
  const made = await newStudy(host, {
    command: "run",
    file: scriptPath,
    author,
    headless: values.headless === true,
    out,
    writes: values.out === undefined ? [] : [values.out],
    sweepLimit: sweepLimit.success,
    see:
      values.out === undefined
        ? "To see it, save the study with --out and open that file in Loadpath."
        : "Open the saved study to see it.",
  })
  if (Result.isFailure(made)) return report(out, toolFailure(made.failure))
  const study = made.success
  out.nameFrom(study.snapshot)
  const steps: unknown[] = []
  let ranAny = false

  for (const [index, entry] of script.success.entries()) {
    // A step's name as written: a command's name as it is, anything else (an object, a number, a
    // 100,000-character string) quoted and clipped, as errors quote input.
    const written = entry["cmd"]
    const cmd = isCommandName(written) ? written : quoteInput(written)
    const command = parseCommand(entry)
    if (Result.isSuccess(command) && command.success.cmd === "study.run") {
      const ran = await runStudy(host, study, out)
      if (Result.isFailure(ran)) {
        const failure = toolFailure(ran.failure, `script step ${index} (study.run)`)
        out.result({ ok: false, failed: { index, cmd, error: errorReply(ran.failure) }, steps })
        if (!out.json) report(out, failure)
        return EXIT.failed
      }
      ranAny = true
      steps.push({ index, cmd, ok: true })
      out.text(`[${index}] study.run\n${formatSummary(ran.success.summary, { forAgent: false })}`)
      continue
    }
    const failed = (error: LoadpathError): number => {
      out.result({ ok: false, failed: { index, cmd, error: errorReply(error) }, steps })
      if (!out.json) {
        process.stderr.write(
          `loadpath run: script step ${index} (${cmd}) failed; later steps did not run.\n`,
        )
        report(out, toolFailure(error))
      }
      return EXIT.failed
    }
    if (Result.isFailure(command)) return failed(command.failure)
    const ran = await study.client.run(command.success)
    if (Result.isFailure(ran)) return failed(ran.failure)
    const line = stepLine(ran.success, command.success, study.snapshot)
    steps.push({ index, cmd, ok: true, result: line })
    out.text(`[${index}] ${cmd}: ${line}`)
  }

  // The result reported and asserted is always of the study the script ends with, the one --out
  // saves: study.run answers it again without solving when nothing changed since the script's run
  // ("alreadyFresh"), and solves the final study when a later step changed it.
  let summary: ResultSummary | null = null
  if (ranAny || assertions.success.length > 0) {
    if (!ranAny) out.note("loadpath: the script has no study.run; running the study for --assert")
    const final = await runStudy(host, study, out)
    if (Result.isFailure(final)) {
      const failure = toolFailure(final.failure, "study.run of the final study")
      if (!out.json) return report(out, failure)
      out.result({
        ok: false,
        failed: { index: null, cmd: "study.run", error: errorReply(final.failure) },
        steps,
      })
      return EXIT.failed
    }
    summary = final.success.summary
    if (final.success.outcome === "solved") {
      if (ranAny) out.note("loadpath: the study changed after its run; ran the final study")
      out.text(formatSummary(summary, { forAgent: false }))
    }
  }

  let saved: string | null = null
  if (values.out !== undefined) {
    const save = await study.client.run({ cmd: "study.save", path: resolve(values.out) })
    if (Result.isFailure(save)) return report(out, toolFailure(save.failure, "--out"))
    saved = resolve(values.out)
    out.text(`Saved ${saved}`)
  }

  const outcomes: readonly AssertionOutcome[] =
    summary === null ? [] : assertions.success.map((a) => evaluate(a, metricsOf(summary)))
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
