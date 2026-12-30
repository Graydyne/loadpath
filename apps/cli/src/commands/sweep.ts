import type { Host } from "@loadpath/tools"
import { writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { type SweepResult, commandInput, percentOf } from "@loadpath/contracts"
import { formatSweep } from "@loadpath/text"
import { Result } from "effect"
import { type AssertionOutcome, evaluate, parseAssertions } from "../assert.ts"
import {
  EXIT,
  HEADLESS_FLAG,
  defaultAuthor,
  positiveInt,
  report,
  start,
  toolFailure,
  usage,
} from "../cli.ts"
import { openStudy } from "../place.ts"

const SWEEP_HELP = `Usage: loadpath sweep <study.loadpath.json> --item <id> --field <field> --values <v1,v2,...> [options]

Re-run a study once per value of one item field and print a table (verdict, quality, minimum
safety factor, peak stress, peak displacement). The study file is not changed.

Options:
  --item <id>         The item to vary, e.g. load-1 (loadpath check or the app shows ids)
  --field <field>     Its field, e.g. value
  --values <list>     Comma-separated values in the field's format: "250 N,500 N,750 N"
  --assert <expr>     Must hold for every value; repeatable ("sf>=2", "disp<=0.5mm", "quality!=red")
  --csv <file>        Also write the table as CSV
  --sweep-limit <n>   Largest sweep allowed (default 25)
  --headless          Run in this process, without the Loadpath app (CI, batch work)
  --json              Print one JSON document (the default when stdout is not a terminal)
  --human             Print text even when stdout is not a terminal

Exit codes: 0 ok, 1 the sweep failed, 2 bad arguments, 3 an --assert failed for some value.

Example (CI, scenario 4):
  loadpath sweep bracket.loadpath.json --item load-1 --field value --values "400 N,500 N,600 N" --assert "sf>=2" --csv sweep.csv`

const csvCell = (v: string | number | boolean | null | undefined): string => {
  const s = v === null || v === undefined ? "" : String(v)
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
}

const toCsv = (table: SweepResult): string => {
  const header = [
    "value",
    "ok",
    "status",
    "quality",
    "pass",
    "min_safety_factor",
    "peak_von_mises_mpa",
    "max_displacement_mm",
    "singularities",
    "headline_or_error",
  ]
  const rows = table.rows.map((r) =>
    r.ok
      ? [
          r.value,
          true,
          r.metrics.status,
          r.metrics.badge,
          r.metrics.pass,
          r.metrics.minSafetyFactor,
          r.metrics.peakVonMises,
          r.metrics.maxDisplacement,
          r.metrics.singularities,
          r.headline,
        ]
      : [r.value, false, "", "", "", "", "", "", "", `${r.error.code}: ${r.error.message}`],
  )
  return `${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`
}

const parseValue = (raw: string): string | number => {
  const trimmed = raw.trim()
  return trimmed !== "" && Number.isFinite(Number(trimmed)) ? Number(trimmed) : trimmed
}

export const sweep = async (argv: readonly string[], host: Host): Promise<number> => {
  const started = start(
    argv,
    {
      item: { type: "string" },
      field: { type: "string" },
      values: { type: "string" },
      assert: { type: "string", multiple: true },
      csv: { type: "string" },
      "sweep-limit": { type: "string" },
      ...HEADLESS_FLAG,
    },
    "sweep",
    SWEEP_HELP,
  )
  if (started.done !== null) return started.done
  const { values, positionals, out } = started
  const file = positionals[0]
  if (
    file === undefined ||
    values.item === undefined ||
    values.field === undefined ||
    values.values === undefined
  ) {
    return report(
      out,
      usage(
        "loadpath sweep needs a study file, --item, --field and --values.",
        "Run `loadpath sweep --help` for the usage.",
      ),
    )
  }
  const assertions = parseAssertions(values.assert ?? [])
  if (Result.isFailure(assertions)) return report(out, assertions.failure)
  const limit = positiveInt(values["sweep-limit"], "--sweep-limit", 25)
  if (Result.isFailure(limit)) return report(out, limit.failure)
  const command = commandInput("study.sweep", {
    parameter: { item: values.item, field: values.field },
    values: values.values.split(",").map(parseValue),
  })
  if (Result.isFailure(command)) return report(out, toolFailure(command.failure))
  const author = defaultAuthor(undefined)
  const study = await openStudy(host, {
    command: "sweep",
    file,
    author,
    headless: values.headless === true,
    out,
    sweepLimit: limit.success,
  })
  if (Result.isFailure(study)) return report(out, toolFailure(study.failure))
  out.nameFrom(study.success.snapshot)
  let last = -1
  const stop = study.success.subscribe((e) => {
    if (e.type !== "run.progress") return
    const pct = percentOf(e.progress)
    if (Math.floor(pct / 10) > last) {
      last = Math.floor(pct / 10)
      out.note(`loadpath: sweep ${pct}%`)
    }
  })
  const decoded = await study.success.client.run(command.success)
  stop()
  if (Result.isFailure(decoded)) return report(out, toolFailure(decoded.failure))
  const table = decoded.success
  out.text(formatSweep(table))
  if (values.csv !== undefined) {
    await writeFile(resolve(values.csv), toCsv(table))
    out.text(`Wrote ${resolve(values.csv)}`)
  }
  const outcomes: AssertionOutcome[] = []
  for (const row of table.rows) {
    for (const a of assertions.success) {
      const o = row.ok
        ? evaluate(a, row.metrics)
        : { assertion: a.text, ok: false, actual: `run failed: ${row.error.message}` }
      outcomes.push({ ...o, assertion: `${o.assertion} at ${String(row.value)}` })
    }
  }
  for (const o of outcomes.filter((x) => !x.ok)) out.text(`assert FAIL ${o.assertion}: ${o.actual}`)
  const failed = outcomes.filter((o) => !o.ok).length
  if (assertions.success.length > 0 && failed === 0)
    out.text(`All ${outcomes.length} assertions hold.`)
  out.result({ ok: failed === 0, table, assertions: outcomes })
  return failed > 0 ? EXIT.assertion : EXIT.ok
}
