import { REPORT_FORMATS, type ReportFormat } from "@loadpath/contracts"
import type { Host } from "@loadpath/tools"
import { resolve } from "node:path"
import { formatSummary } from "@loadpath/text"
import { Result } from "effect"
import {
  EXIT,
  HEADLESS_FLAG,
  defaultAuthor,
  report as fail,
  start,
  toolFailure,
  usage,
} from "../cli.ts"
import { openStudy } from "../place.ts"
import { runStudy } from "../study.ts"

const REPORT_HELP = `Usage: loadpath report <study.loadpath.json> --out <report.pdf> [--format html|pdf|docx] [--json | --human]

Open a study, run it, and write a report: the verdict and quality checks first, then the results,
pictures, and the setup with who created each item (human or agent). The format comes from
--format, else from the --out extension (.html, .pdf, .docx). It runs in the Loadpath app, in a tab
of its own; --headless runs it in this process (CI, batch work), where PDF is printed by headless
Chrome or Edge (or LOADPATH_CHROMIUM). Pages are A4 or Letter by your locale; Word files open in
Word and LibreOffice.
Exit code 1 if the run is refused.`

/** The --format flag, checked here at the edge: only the formats report.export writes. */
const formatFlag = (value: string | undefined): Result.Result<ReportFormat | undefined, string> => {
  if (value === undefined) return Result.succeed(undefined)
  const format = REPORT_FORMATS.find((f) => f === value)
  return format === undefined
    ? Result.fail(`--format must be one of ${REPORT_FORMATS.join(", ")}, not "${value}".`)
    : Result.succeed(format)
}

export const report = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    { out: { type: "string" }, format: { type: "string" }, ...HEADLESS_FLAG },
    "report",
    REPORT_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const file = positionals[0]
  if (file === undefined || values.out === undefined) {
    return fail(
      out,
      usage(
        "loadpath report needs a study file and --out.",
        "Run `loadpath report --help` for the usage.",
      ),
    )
  }
  const format = formatFlag(values.format)
  if (Result.isFailure(format))
    return fail(out, usage(format.failure, "Run `loadpath report --help` for the usage."))
  const author = defaultAuthor(undefined)
  const study = await openStudy(host, {
    command: "report",
    file,
    author,
    headless: values.headless === true,
    out,
    writes: [values.out],
  })
  if (Result.isFailure(study)) return fail(out, toolFailure(study.failure))
  out.nameFrom(study.success.snapshot)
  const ran = await runStudy(host, study.success, out)
  if (Result.isFailure(ran)) return fail(out, toolFailure(ran.failure))
  out.text(formatSummary(ran.success.summary, { forAgent: false }))
  const written = await study.success.client.run({
    cmd: "report.export",
    path: resolve(values.out),
    ...(format.success === undefined ? {} : { format: format.success }),
  })
  if (Result.isFailure(written)) return fail(out, toolFailure(written.failure))
  const { path, format: wrote } = written.success
  out.text(`Wrote ${path}`)
  out.result({ ok: true, path, format: wrote, summary: ran.success })
  return EXIT.ok
}
