import { parseQuantity, type ResultSummary } from "@loadpath/contracts"
import { num } from "@loadpath/mcp"
import { Result } from "effect"
import { type CliError, cliError } from "./cli.ts"

/*
 * `--assert` expressions for CI (scenario 4), parsed once at the boundary into typed checks:
 *   sf>=2            minimum safety factor
 *   disp<=0.5mm      peak displacement (a length; the unit is required)
 *   vm<200MPa        peak trusted von Mises stress (a stress; the unit is required)
 *   quality!=red     quality badge (green, amber, red)
 *   pass             the verdict passes the study's criteria
 * A refused run, or a stress that is not trusted, fails every check that needs the number.
 */

type Op = ">=" | "<=" | ">" | "<" | "==" | "!="

export type Assertion =
  | {
      readonly text: string
      readonly metric: "sf" | "disp" | "vm"
      readonly op: Op
      readonly value: number
      readonly unit: string
    }
  | {
      readonly text: string
      readonly metric: "quality"
      readonly op: "==" | "!="
      readonly value: "green" | "amber" | "red"
    }
  | { readonly text: string; readonly metric: "pass" }

export interface AssertionOutcome {
  readonly assertion: string
  readonly ok: boolean
  readonly actual: string
}

const METRICS: Readonly<Record<string, "sf" | "disp" | "vm" | "quality">> = {
  sf: "sf",
  "safety-factor": "sf",
  disp: "disp",
  displacement: "disp",
  vm: "vm",
  stress: "vm",
  vonmises: "vm",
  quality: "quality",
  badge: "quality",
}

const EXPRESSION = /^\s*([a-zA-Z-]+)\s*(>=|<=|==|!=|>|<)\s*(.+?)\s*$/

const usage = (text: string, why: string): CliError =>
  cliError(
    "usage",
    `--assert "${text}": ${why}`,
    'Write it as <metric><op><value>, e.g. "sf>=2", "disp<=0.5mm", "vm<200MPa", "quality!=red", or just "pass". Metrics: sf, disp, vm, quality, pass.',
  )

export const parseAssertion = (text: string): Result.Result<Assertion, CliError> => {
  if (text.trim() === "pass") return Result.succeed({ text, metric: "pass" })
  const match = EXPRESSION.exec(text)
  if (match === null) return Result.fail(usage(text, "it is not a comparison"))
  const [, rawMetric = "", op = "", rawValue = ""] = match
  const metric = METRICS[rawMetric.toLowerCase()]
  if (metric === undefined) return Result.fail(usage(text, `"${rawMetric}" is not a metric`))
  if (metric === "quality") {
    if (op !== "==" && op !== "!=")
      return Result.fail(usage(text, "quality only compares with == or !="))
    if (rawValue !== "green" && rawValue !== "amber" && rawValue !== "red") {
      return Result.fail(usage(text, "quality is green, amber or red"))
    }
    return Result.succeed({ text, metric, op, value: rawValue })
  }
  if (metric === "sf") {
    const value = Number(rawValue)
    if (!Number.isFinite(value))
      return Result.fail(usage(text, "a safety factor is a plain number"))
    return Result.succeed({ text, metric, op: op as Op, value, unit: "" })
  }
  const parsed = parseQuantity(rawValue, metric === "disp" ? "length" : "pressure")
  if (Result.isFailure(parsed))
    return Result.fail(usage(text, `${parsed.failure.message} ${parsed.failure.fix}`))
  return Result.succeed({
    text,
    metric,
    op: op as Op,
    value: parsed.success.value,
    unit: metric === "disp" ? "mm" : "MPa",
  })
}

export const parseAssertions = (
  texts: readonly string[],
): Result.Result<readonly Assertion[], CliError> => {
  const out: Assertion[] = []
  for (const t of texts) {
    const parsed = parseAssertion(t)
    if (Result.isFailure(parsed)) return Result.fail(parsed.failure)
    out.push(parsed.success)
  }
  return Result.succeed(out)
}

const compare = (a: number, op: Op, b: number): boolean => {
  switch (op) {
    case ">=":
      return a >= b
    case "<=":
      return a <= b
    case ">":
      return a > b
    case "<":
      return a < b
    case "==":
      return a === b
    case "!=":
      return a !== b
  }
}

export interface Measured {
  readonly status: ResultSummary["status"]
  readonly badge: ResultSummary["quality"]["badge"]
  readonly pass: boolean | null
  readonly sf: number | null
  readonly disp: number | null
  readonly vm: number | null
}

export const measured = (s: ResultSummary): Measured => ({
  status: s.status,
  badge: s.quality.badge,
  pass: s.verdict.pass,
  sf: s.peaks.safetyFactor.min,
  disp: s.peaks.displacement.value,
  vm: s.peaks.vonMises.trusted ? s.peaks.vonMises.value : null,
})

export const evaluate = (assertion: Assertion, m: Measured): AssertionOutcome => {
  const result = (ok: boolean, actual: string) => ({ assertion: assertion.text, ok, actual })
  if (assertion.metric === "pass") {
    return result(
      m.pass === true,
      m.status === "refused"
        ? "run refused"
        : m.pass === null
          ? "no criteria set"
          : m.pass
            ? "pass"
            : "fail",
    )
  }
  if (assertion.metric === "quality") {
    return result(
      assertion.op === "==" ? m.badge === assertion.value : m.badge !== assertion.value,
      m.badge,
    )
  }
  if (m.status === "refused") return result(false, "run refused: no numbers")
  const value = m[assertion.metric]
  if (value === null) {
    return result(false, assertion.metric === "vm" ? "no trusted peak stress" : "not available")
  }
  return result(
    compare(value, assertion.op, assertion.value),
    `${num(value)}${assertion.unit === "" ? "" : ` ${assertion.unit}`} (quality ${m.badge})`,
  )
}
