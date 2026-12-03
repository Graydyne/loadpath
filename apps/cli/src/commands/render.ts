import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { RENDER_FIELDS, RENDER_VIEWS, isRecord } from "@loadpath/contracts"
import { formatSummary, verdictLine } from "@loadpath/mcp"
import { Result } from "effect"
import { EXIT, cliError, defaultAuthor, fromToolError, output, parse, report } from "../cli.ts"
import { exec, openStudy, runStudy } from "../study.ts"

export const RENDER_HELP = `Usage: loadpath render <study.loadpath.json> --field <field> --out <file.png> [options]

Open a study, run it (result fields need a fresh run), and write a PNG of a result contour, the
mesh or the setup. Prints the verdict with the picture's path.

Options:
  --field <field>     ${RENDER_FIELDS.join(", ")} (required)
  --out <file.png>    Where to write the picture (required)
  --view <view>       ${RENDER_VIEWS.join(", ")} (default iso)
  --deformed <scale>  Draw the deformed shape, displacements times this scale
  --width <px>        Default 800
  --height <px>       Default 600
  --json              Print one JSON document instead of text

Example:
  loadpath render bracket.loadpath.json --field vonMises --out bracket.png`

const isOneOf = <T extends string>(list: readonly T[], value: string): value is T =>
  (list as readonly string[]).includes(value)

export const render = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      field: { type: "string" },
      out: { type: "string" },
      view: { type: "string" },
      deformed: { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "render",
  )
  if (Result.isFailure(args)) return report(output(false), args.failure)
  const { values, positionals } = args.success
  const out = output(values.json === true)
  if (values.help === true) {
    process.stdout.write(`${RENDER_HELP}\n`)
    return EXIT.ok
  }
  const file = positionals[0]
  const field = values.field
  if (file === undefined || field === undefined || values.out === undefined) {
    return report(
      out,
      cliError(
        "usage",
        "loadpath render needs a study file, --field and --out.",
        "Run `loadpath render --help` for the usage.",
      ),
    )
  }
  if (!isOneOf(RENDER_FIELDS, field)) {
    return report(
      out,
      cliError(
        "usage",
        `--field "${field}" is not a field.`,
        `Use one of: ${RENDER_FIELDS.join(", ")}.`,
      ),
    )
  }
  const numbers: Record<string, number> = {}
  for (const key of ["deformed", "width", "height"] as const) {
    const raw = values[key]
    if (raw === undefined) continue
    const n = Number(raw)
    if (!Number.isFinite(n))
      return report(
        out,
        cliError("usage", `--${key} must be a number, got "${raw}".`, `Example: --${key} 50`),
      )
    numbers[key] = n
  }
  const author = defaultAuthor(undefined)
  const session = await openStudy(file, author)
  if (Result.isFailure(session)) return report(out, fromToolError(session.failure), session.failure)
  let headline: string | null = null
  let summary: unknown = null
  if (field !== "setup" && field !== "mesh") {
    const ran = await runStudy(session.success, author, out)
    if (Result.isFailure(ran)) return report(out, fromToolError(ran.failure), ran.failure)
    headline = verdictLine(ran.success)
    summary = ran.success
    out.text(formatSummary(ran.success, { forAgent: false }))
  }
  const rendered = await exec(
    session.success,
    {
      cmd: "results.render",
      field,
      ...(values.view === undefined ? {} : { view: values.view }),
      ...numbers,
    },
    author,
  )
  if (Result.isFailure(rendered))
    return report(out, fromToolError(rendered.failure), rendered.failure)
  const base64 = isRecord(rendered.success) ? rendered.success["base64"] : undefined
  if (typeof base64 !== "string") {
    return report(
      out,
      cliError(
        "failed",
        "The renderer returned no picture.",
        "Report this bug; results.summary still has the numbers.",
        "never",
      ),
    )
  }
  const target = resolve(values.out)
  await writeFile(target, Buffer.from(base64, "base64"))
  out.text(`Wrote ${target}${headline === null ? "" : ` (${headline.split(".")[0]})`}`)
  out.result({ ok: true, path: target, summary })
  return EXIT.ok
}
