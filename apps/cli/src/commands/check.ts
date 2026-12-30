import type { Host } from "@loadpath/tools"
import { formatChecked } from "@loadpath/text"
import { Result } from "effect"
import { EXIT, HEADLESS_FLAG, defaultAuthor, report, start, toolFailure, usage } from "../cli.ts"
import { openStudy } from "../place.ts"

const CHECK_HELP = `Usage: loadpath check <study.loadpath.json> [--json | --human]

Open a study, re-match its geometry and run the pre-solve checks (missing material, supports or
loads, under-constrained parts, unresolved targets, suspicious magnitudes). Prints each problem
with its fix, then the setup in words. Exit code 1 when any error is found, 0 when the study is
ready to run. To compare the setup with a request, send study.check with "expect" in a script.

check solves nothing, so it always runs in this process and shows nothing in the Loadpath app; its
output says so.`

export const check = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(argv, { ...HEADLESS_FLAG }, "check", CHECK_HELP)
  if (started.done !== null) return started.done
  const { out, positionals, values } = started
  const file = positionals[0]
  if (file === undefined) {
    return report(
      out,
      usage("loadpath check needs a study file.", "Run `loadpath check --help` for the usage."),
    )
  }
  const author = defaultAuthor(undefined)
  const study = await openStudy(host, {
    command: "check",
    file,
    author,
    headless: values.headless === true,
    out,
  })
  if (Result.isFailure(study)) return report(out, toolFailure(study.failure))
  out.nameFrom(study.success.snapshot)
  const checked = await study.success.client.run({ cmd: "study.check" })
  if (Result.isFailure(checked)) return report(out, toolFailure(checked.failure))
  const { problems, intent } = checked.success
  const errors = problems.filter((p) => p.severity === "error").length
  out.text(formatChecked(checked.success))
  out.result({ ok: errors === 0, problems, intent })
  return errors === 0 ? EXIT.ok : EXIT.failed
}
