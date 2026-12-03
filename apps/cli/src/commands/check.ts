import { formatProblems } from "@loadpath/mcp"
import { Result } from "effect"
import { EXIT, cliError, defaultAuthor, fromToolError, output, parse, report } from "../cli.ts"
import { exec, openStudy } from "../study.ts"
import { decodeProblems } from "./problems.ts"

export const CHECK_HELP = `Usage: loadpath check <study.loadpath.json> [--json]

Open a study, re-match its geometry and run the pre-solve checks (missing material, supports or
loads, under-constrained parts, unresolved targets, suspicious magnitudes). Prints each problem
with its fix. Exit code 1 when any error is found, 0 when the study is ready to run.`

export const check = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "check",
  )
  if (Result.isFailure(args)) return report(output(false), args.failure)
  const out = output(args.success.values.json === true)
  if (args.success.values.help === true) {
    process.stdout.write(`${CHECK_HELP}\n`)
    return EXIT.ok
  }
  const file = args.success.positionals[0]
  if (file === undefined) {
    return report(
      out,
      cliError(
        "usage",
        "loadpath check needs a study file.",
        "Run `loadpath check --help` for the usage.",
      ),
    )
  }
  const author = defaultAuthor(undefined)
  const session = await openStudy(file, author)
  if (Result.isFailure(session)) return report(out, fromToolError(session.failure), session.failure)
  const checked = Result.flatMap(
    await exec(session.success, { cmd: "study.check" }, author),
    decodeProblems,
  )
  if (Result.isFailure(checked)) return report(out, fromToolError(checked.failure), checked.failure)
  const problems = checked.success
  const errors = problems.filter((p) => p.severity === "error").length
  out.text(formatProblems(problems))
  out.result({ ok: errors === 0, problems })
  return errors === 0 ? EXIT.ok : EXIT.failed
}
