import {
  EXPORT_PLOTS,
  RESULT_EXPORT_FILE,
  RESULT_EXPORT_FORMATS,
  type ResultExportFormat,
  resultExportFormatOf,
} from "@loadpath/contracts"
import type { Host } from "@loadpath/tools"
import { resolve } from "node:path"
import { formatSummary, verdictLine } from "@loadpath/text"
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

const EXPORT_HELP = `Usage: loadpath export <study.loadpath.json> --format viewer|vtu|gif [--out <file>] [--field <plot>]

Open a study, run it, and write its results for people without Loadpath:
  viewer  one HTML page with the part, its plots, the legend and the verdict; opens offline in
          any browser (turn, zoom, switch plot, animate)
  vtu     the solved mesh and every nodal field at full precision, for ParaView
  gif     the deformation looping, one plot (--field ${EXPORT_PLOTS.join(", ")}; default vonMises)
The format comes from --format, else from the --out extension (.html, .vtu, .gif). Without --out
the file is <part>-results.<ext> next to the study. It runs in the Loadpath app, in a tab of
its own; --headless runs it in this process (CI, batch work). Exit code 1 if the run is refused.

Example:
  loadpath export bracket.loadpath.json --format viewer --out bracket.html`

/** --format, else the --out extension: checked here at the edge. */
const formatOf = (
  flag: string | undefined,
  outPath: string | undefined,
): Result.Result<ResultExportFormat, string> => {
  if (flag !== undefined) {
    const format = RESULT_EXPORT_FORMATS.find((f) => f === flag)
    return format === undefined
      ? Result.fail(`--format must be one of ${RESULT_EXPORT_FORMATS.join(", ")}, not "${flag}".`)
      : Result.succeed(format)
  }
  const named = outPath === undefined ? null : resultExportFormatOf(outPath)
  return named === null
    ? Result.fail("Give --format, or an --out ending in .html, .vtu or .gif.")
    : Result.succeed(named)
}

export const exportResults = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    {
      out: { type: "string" },
      format: { type: "string" },
      field: { type: "string" },
      ...HEADLESS_FLAG,
    },
    "export",
    EXPORT_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const file = positionals[0]
  const help = "Run `loadpath export --help` for the usage."
  if (file === undefined) return fail(out, usage("loadpath export needs a study file.", help))
  const format = formatOf(values.format, values.out)
  if (Result.isFailure(format)) return fail(out, usage(format.failure, help))
  const field = EXPORT_PLOTS.find((p) => p === values.field)
  if (values.field !== undefined && field === undefined)
    return fail(out, usage(`--field must be one of ${EXPORT_PLOTS.join(", ")}.`, help))
  const study = await openStudy(host, {
    command: "export",
    file,
    author: defaultAuthor(undefined),
    headless: values.headless === true,
    out,
    writes: values.out === undefined ? [] : [values.out],
  })
  if (Result.isFailure(study)) return fail(out, toolFailure(study.failure))
  out.nameFrom(study.success.snapshot)
  const ran = await runStudy(host, study.success, out)
  if (Result.isFailure(ran)) return fail(out, toolFailure(ran.failure))
  out.text(formatSummary(ran.success.summary, { forAgent: false }))
  const written = await study.success.client.run({
    cmd: "results.export",
    format: format.success,
    ...(values.out === undefined ? {} : { path: resolve(values.out) }),
    ...(field === undefined ? {} : { field }),
  })
  if (Result.isFailure(written)) return fail(out, toolFailure(written.failure))
  const w = written.success
  out.text(
    `Wrote ${w.path} (${Math.ceil(w.bytes / 1024)} kB). ${RESULT_EXPORT_FILE[w.format].opens}`,
  )
  out.result({ ok: true, ...w, verdict: verdictLine(ran.success.summary), summary: ran.success })
  return EXIT.ok
}
