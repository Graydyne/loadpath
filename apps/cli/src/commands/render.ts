import type { Host } from "@loadpath/tools"
import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  RENDER_FIELDS,
  RENDER_FRAMES,
  RENDER_THEMES,
  RENDER_VIEWS,
  commandInput,
} from "@loadpath/contracts"
import { formatSummary, verdictLine } from "@loadpath/text"
import { Result } from "effect"
import { EXIT, defaultAuthor, report, start, toolFailure, usage } from "../cli.ts"
import { openStudy, runStudy } from "../study.ts"

export const RENDER_HELP = `Usage: loadpath render <study.loadpath.json> --field <field> --out <file.png> [options]

Open a study, run it (result fields need a fresh run), and write a PNG of a result contour, the
mesh or the setup. Prints the verdict with the picture's path.

Options:
  --field <field>     ${RENDER_FIELDS.join(", ")} (required)
  --out <file.png>    Where to write the picture (required)
  --view <view>       ${RENDER_VIEWS.join(", ")} (default iso)
  --deformed <scale>  Draw the deformed shape, displacements times this scale
  --theme <theme>     ${RENDER_THEMES.join(", ")} background (default dark)
  --frame <frame>     ${RENDER_FRAMES.join(", ")}: the whole part (default) or a close-up of the
                      weakest spot, from the first view that sees it unless --view is given
  --width <px>        Default 800
  --height <px>       Default 600
  --json              Print one JSON document (the default when stdout is not a terminal)
  --human             Print text even when stdout is not a terminal

Example:
  loadpath render bracket.loadpath.json --field vonMises --out bracket.png`

const isOneOf = <T extends string>(list: readonly T[], value: string): value is T =>
  (list as readonly string[]).includes(value)

export const render = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    {
      field: { type: "string" },
      out: { type: "string" },
      view: { type: "string" },
      deformed: { type: "string" },
      width: { type: "string" },
      height: { type: "string" },
      theme: { type: "string" },
      frame: { type: "string" },
    },
    "render",
    RENDER_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const file = positionals[0]
  const field = values.field
  if (file === undefined || field === undefined || values.out === undefined) {
    return report(
      out,
      usage(
        "loadpath render needs a study file, --field and --out.",
        "Run `loadpath render --help` for the usage.",
      ),
    )
  }
  if (!isOneOf(RENDER_FIELDS, field)) {
    return report(
      out,
      usage(`--field "${field}" is not a field.`, `Use one of: ${RENDER_FIELDS.join(", ")}.`),
    )
  }
  const numbers: Record<string, number> = {}
  for (const key of ["deformed", "width", "height"] as const) {
    const raw = values[key]
    if (raw === undefined) continue
    const n = Number(raw)
    if (!Number.isFinite(n))
      return report(out, usage(`--${key} must be a number, got "${raw}".`, `Example: --${key} 50`))
    numbers[key] = n
  }
  const command = commandInput("results.render", {
    field,
    ...(values.view === undefined ? {} : { view: values.view }),
    ...(values.theme === undefined ? {} : { theme: values.theme }),
    ...(values.frame === undefined ? {} : { frame: values.frame }),
    ...numbers,
  })
  if (Result.isFailure(command)) return report(out, toolFailure(command.failure))
  const author = defaultAuthor(undefined)
  const study = await openStudy(host, file, author)
  if (Result.isFailure(study)) return report(out, toolFailure(study.failure))
  out.nameFrom(() => study.success.session.snapshot())
  let headline: string | null = null
  let summary: unknown = null
  if (field !== "setup" && field !== "mesh") {
    const ran = await runStudy(host, study.success, out)
    if (Result.isFailure(ran)) return report(out, toolFailure(ran.failure))
    headline = verdictLine(ran.success.summary)
    summary = ran.success.summary
    out.text(formatSummary(ran.success.summary, { forAgent: false }))
  }
  const rendered = await study.success.client.run(command.success)
  if (Result.isFailure(rendered)) return report(out, toolFailure(rendered.failure))
  const target = resolve(values.out)
  await writeFile(target, Buffer.from(rendered.success.base64, "base64"))
  out.text(`Wrote ${target}${headline === null ? "" : ` (${headline.split(".")[0]})`}`)
  out.result({ ok: true, path: target, summary })
  return EXIT.ok
}
