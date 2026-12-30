import type { Host } from "@loadpath/tools"
import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  RENDER_FIELDS,
  RENDER_FRAMES,
  RENDER_THEMES,
  RENDER_VIEWS,
  STRESS_MODES,
  FOS_VIEWS,
  commandInput,
} from "@loadpath/contracts"
import { formatSummary, verdictLine } from "@loadpath/text"
import { Result } from "effect"
import { EXIT, HEADLESS_FLAG, defaultAuthor, report, start, toolFailure, usage } from "../cli.ts"
import { openStudy } from "../place.ts"
import { runStudy } from "../study.ts"

const RENDER_HELP = `Usage: loadpath render <study.loadpath.json> --field <field> --out <file.png> [options]

Open a study, run it (result fields need a fresh run), and write a PNG of a result contour, the
mesh or the setup. Prints the verdict with the picture's path.

Options:
  --field <field>     ${RENDER_FIELDS.join(", ")} (required)
  --out <file.png>    Where to write the picture (required)
  --view <view>       ${RENDER_VIEWS.join(", ")} (default iso)
  --deformed <scale>  Draw the deformed shape: "auto", or displacements times this factor
                      (1 is the true scale)
  --undeformed        Outline the undeformed shape over the deformed one
  --range <range>     Legend range: auto (default), limit (yield, or the safety-factor target),
                      or min:max with either end left open, e.g. 0:200 or :150
  --fos <view>        ${FOS_VIEWS.join(", ")}: the safety factor as a contour, or red below the target
  --isolate           Dim everything but the excluded sharp corners
  --stress <mode>     ${STRESS_MODES.join(", ")}: von Mises averaged (default) or element values
  --theme <theme>     ${RENDER_THEMES.join(", ")} background (default dark)
  --frame <frame>     ${RENDER_FRAMES.join(", ")}: the whole part (default) or a close-up of the
                      weakest spot, from the first view that sees it unless --view is given
  --clip <section>    A section, the cut face filled from inside: "+Z" (through the middle),
                      "+Z@10" (at z = 10 mm), or a section as JSON, e.g.
                      '{"through": "weakest", "normal": "+Y"}' or '{"through": "face.top"}'
  --width <px>        Default 800
  --height <px>       Default 600
  --headless          Run in this process, without the Loadpath app (CI, batch work)
  --json              Print one JSON document (the default when stdout is not a terminal)
  --human             Print text even when stdout is not a terminal

Example:
  loadpath render bracket.loadpath.json --field vonMises --out bracket.png`

/**
 * --clip as typed: "+Z", "+Z@10" or a JSON section. Null when it is none of these; the command's
 * own decoding then checks the section itself (a zero normal, a curved face without one).
 */
export const clipArg = (raw: string): unknown => {
  const axis = /^([+-][XYZ])(?:@(-?[\d.]+(?:e-?\d+)?))?$/i.exec(raw.trim())
  if (axis !== null) {
    const normal = (axis[1] ?? "").toUpperCase()
    return axis[2] === undefined ? { normal } : { normal, at: Number(axis[2]) }
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** --deformed as typed: "auto" or a number; null when it is neither (the schema checks > 0). */
export const deformedArg = (raw: string): "auto" | number | null => {
  if (raw.trim() === "auto") return "auto"
  const n = Number(raw)
  return raw.trim() !== "" && Number.isFinite(n) ? n : null
}

/** --range as typed: "auto", "limit" or "min:max" with either end open; null otherwise. */
export const rangeArg = (raw: string): unknown => {
  const t = raw.trim()
  if (t === "auto" || t === "limit") return t
  const m = /^(-?[\d.]+(?:e-?\d+)?)?:(-?[\d.]+(?:e-?\d+)?)?$/i.exec(t)
  if (m === null || (m[1] === undefined && m[2] === undefined)) return null
  return {
    ...(m[1] === undefined ? {} : { min: Number(m[1]) }),
    ...(m[2] === undefined ? {} : { max: Number(m[2]) }),
  }
}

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
      stress: { type: "string" },
      clip: { type: "string" },
      undeformed: { type: "boolean" },
      range: { type: "string" },
      fos: { type: "string" },
      isolate: { type: "boolean" },
      ...HEADLESS_FLAG,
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
  for (const key of ["width", "height"] as const) {
    const raw = values[key]
    if (raw === undefined) continue
    const n = Number(raw)
    if (!Number.isFinite(n))
      return report(out, usage(`--${key} must be a number, got "${raw}".`, `Example: --${key} 50`))
    numbers[key] = n
  }
  const deformed = values.deformed === undefined ? undefined : deformedArg(values.deformed)
  if (deformed === null)
    return report(
      out,
      usage(
        `--deformed must be "auto" or a number, got "${values.deformed}".`,
        "Example: --deformed 50",
      ),
    )
  const range = values.range === undefined ? undefined : rangeArg(values.range)
  if (range === null)
    return report(
      out,
      usage(
        `--range "${values.range}" is not a range.`,
        "Use auto, limit, or min:max, e.g. 0:200.",
      ),
    )
  const clip = values.clip === undefined ? undefined : clipArg(values.clip)
  if (clip === null)
    return report(
      out,
      usage(
        `--clip "${values.clip}" is not a section.`,
        'Use an axis ("+Z"), an axis at a coordinate ("+Z@10") or JSON (\'{"through": "weakest", "normal": "+Y"}\').',
      ),
    )
  const command = commandInput("results.render", {
    field,
    ...(values.view === undefined ? {} : { view: values.view }),
    ...(values.theme === undefined ? {} : { theme: values.theme }),
    ...(values.frame === undefined ? {} : { frame: values.frame }),
    ...(values.stress === undefined ? {} : { stress: values.stress }),
    ...(clip === undefined ? {} : { clip }),
    ...(deformed === undefined ? {} : { deformed }),
    ...(values.undeformed === true ? { undeformed: true } : {}),
    ...(range === undefined ? {} : { range }),
    ...(values.fos === undefined ? {} : { fos: values.fos }),
    ...(values.isolate === true ? { isolate: "singular" } : {}),
    ...numbers,
  })
  if (Result.isFailure(command)) return report(out, toolFailure(command.failure))
  const author = defaultAuthor(undefined)
  const study = await openStudy(host, {
    command: "render",
    file,
    author,
    headless: values.headless === true,
    out,
  })
  if (Result.isFailure(study)) return report(out, toolFailure(study.failure))
  out.nameFrom(study.success.snapshot)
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
