import { resolve } from "node:path"
import { formatSummary } from "@loadpath/mcp"
import { Result } from "effect"
import {
  EXIT,
  cliError,
  defaultAuthor,
  fromToolError,
  output,
  parse,
  report as fail,
} from "../cli.ts"
import { exec, openStudy, runStudy } from "../study.ts"

export const REPORT_HELP = `Usage: loadpath report <study.loadpath.json> --out <report.html> [--json]

Open a study, run it, and write an HTML report: the setup with who created each item (human or
agent), pictures, results, quality checks and the verdict. Open it in a browser; print to PDF if
you need one. Exit code 1 if the run is refused.`

export const report = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      out: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "report",
  )
  if (Result.isFailure(args)) return fail(output(false), args.failure)
  const { values, positionals } = args.success
  const out = output(values.json === true)
  if (values.help === true) {
    process.stdout.write(`${REPORT_HELP}\n`)
    return EXIT.ok
  }
  const file = positionals[0]
  if (file === undefined || values.out === undefined) {
    return fail(
      out,
      cliError(
        "usage",
        "loadpath report needs a study file and --out.",
        "Run `loadpath report --help` for the usage.",
      ),
    )
  }
  const author = defaultAuthor(undefined)
  const session = await openStudy(file, author)
  if (Result.isFailure(session)) return fail(out, fromToolError(session.failure), session.failure)
  const ran = await runStudy(session.success, author, out)
  if (Result.isFailure(ran)) return fail(out, fromToolError(ran.failure), ran.failure)
  out.text(formatSummary(ran.success, { forAgent: false }))
  const written = await exec(
    session.success,
    { cmd: "report.export", path: resolve(values.out) },
    author,
  )
  if (Result.isFailure(written)) return fail(out, fromToolError(written.failure), written.failure)
  out.text(`Wrote ${resolve(values.out)}`)
  out.result({ ok: true, path: resolve(values.out), summary: ran.success })
  return EXIT.ok
}
