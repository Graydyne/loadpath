import type {
  HeatPointProbe,
  HeatRegionProbe,
  ProbeResult,
  ResultMetrics,
  ResultSummary,
  RunComparison,
  SweepResult,
} from "@loadpath/contracts"
import {
  diffLine,
  formatCount,
  formatFactor,
  formatNumber,
  formatVector,
  matchSummary,
  summaryRunChange,
  toolchainRows,
} from "@loadpath/contracts"
import { SUMMARY_TEXT, fixLine } from "./analysis-text.ts"
import { plural } from "./numbers.ts"

/*
 * Results text. Principle 1 and the PRD guardrail: every results response starts with the
 * verdict and the quality status, so an agent cannot read a number without them.
 */

/**
 * The one word for a run's verdict, wherever text names it: a results reply, a sweep row, a CLI
 * assertion. A refused run has no verdict; `pass` null means no criterion could be judged.
 */
export const verdictWord = (
  status: ResultMetrics["status"],
  pass: ResultMetrics["pass"],
): "REFUSED" | "PASS" | "FAIL" | "NO PASS/FAIL" =>
  status === "refused"
    ? "REFUSED"
    : pass === true
      ? "PASS"
      : pass === false
        ? "FAIL"
        : "NO PASS/FAIL"

/** The line every results response starts with. */
export const verdictLine = (s: ResultSummary): string => {
  const word = verdictWord(s.status, s.verdict.pass)
  return `${word}${word === "NO PASS/FAIL" ? " (no criteria set)" : ""}, quality ${s.quality.badge}. ${s.verdict.headline}`
}

const QUOTE_RULE =
  "Quote every number together with this quality status; say which checks warned and why."

export interface SummaryOptions {
  /** Add the line that tells an agent how to quote the numbers (default true). */
  readonly forAgent?: boolean
}

/** The previous run beside this one, in one line (results.compare, and the summary's `compared`). */
export const comparedLine = (c: RunComparison): string =>
  `Compared with the previous run (${c.previous.finishedAt}): ${c.sentence}`

/** results.compare: the comparison line, and whether a difference plot can be drawn and why not. */
export const formatComparison = (c: RunComparison): string =>
  [
    comparedLine(c),
    c.differenceUnavailable === null
      ? 'Same mesh in both: results.render compare "difference" draws this run minus the previous one.'
      : `No difference plot: ${c.differenceUnavailable}`,
  ].join("\n")

export const formatSummary = (s: ResultSummary, options: SummaryOptions = {}): string => {
  const lines = [verdictLine(s)]
  // What changed since the run before comes right after the verdict: it is why this run was made.
  if (s.diff !== undefined) lines.push(diffLine(s.diff))
  // Where it stands against the design goal: the other half of why it was made.
  if (s.design !== undefined) lines.push(s.design.line)
  lines.push("Quality checks:")
  const width = Math.max(...s.quality.checks.map((c) => c.id.length))
  for (const c of s.quality.checks) {
    lines.push(`  ${c.status.padEnd(4)}  ${c.id.padEnd(width)}  ${c.message}`)
    if (c.fix !== undefined) lines.push(`${" ".repeat(width + 10)}${fixLine(c.fix)}`)
  }
  if (s.verdict.detail !== "") lines.push(`Detail: ${s.verdict.detail}`)
  for (const note of s.verdict.notes) lines.push(`Note: ${note}`)
  if (s.verdict.fix !== undefined) lines.push(fixLine(s.verdict.fix))
  const change = summaryRunChange(s)
  if (change !== null) lines.push(change)
  if (s.compared !== undefined) lines.push(formatComparison(s.compared))
  // The type's own numbers (or, refused, why there are none): one table entry per type.
  for (const x of matchSummary(s, SUMMARY_TEXT)) lines.push(x)
  const toolchain = `Toolchain: ${toolchainRows(s.run.toolchain)
    .map((r) => `${r.label} ${r.value}`)
    .join(", ")}.`
  if (s.status === "refused") return [...lines, toolchain].join("\n")
  lines.push(
    `Mesh: ${formatCount(s.mesh.elements)} elements, ${formatCount(s.mesh.nodes)} nodes, global size ${formatNumber(s.mesh.size)} mm.`,
    toolchain,
  )
  if (s.quality.badge !== "green" && options.forAgent !== false) lines.push(QUOTE_RULE)
  return lines.join("\n")
}

const NOT_TRUSTED = "  NOT TRUSTED"

/** results.probe with pin: whether the user now sees a probe marker. */
const PIN_LINES = {
  shown: ["  A probe marker now shows it in the user's app."],
  "no-app": ["  No Loadpath app is showing this session, so no probe marker went up."],
} as const

/** "Temperature 71.4 °C, heat flux 1,820 W/m²": a heat solve's values at a point. */
const heatLine = (temperature: number, heatFlux: number): string =>
  `  temperature ${formatNumber(temperature)} °C, heat flux ${formatNumber(heatFlux)} W/m²`

/** "at 6 min 40 s": the instant a transient run's values are from; nothing for a steady state. */
const instant = (time: number | null): string =>
  time === null ? "" : ` at ${formatNumber(time)} s into the run`

/** A heat run's probe (thermal, transient thermal): temperatures are always real values. */
const formatHeatProbe = (p: HeatPointProbe | HeatRegionProbe): string => {
  const pin = p.pinned === undefined ? [] : PIN_LINES[p.pinned]
  if ("at" in p) {
    const where =
      p.method === "interpolated"
        ? p.region
        : `nearest node, ${formatNumber(p.distance ?? 0)} mm away (the point is outside the part), ${p.region}`
    return [
      `Probe at ${formatVector(p.at)} (${where})${instant(p.time)}:`,
      heatLine(p.temperature, p.heatFlux),
      ...pin,
    ].join("\n")
  }
  return [
    `Probe over ${plural(p.faces.length, "face")} (${p.faces.join(", ")}), ${p.nodes} nodes${instant(p.time)}:`,
    `  temperature min ${formatNumber(p.temperature.min)} / mean ${formatNumber(p.temperature.mean)} / max ${formatNumber(p.temperature.max)} °C (max at ${formatVector(p.temperature.maxAt)})`,
    `  heat flux max ${formatNumber(p.heatFlux.max)} W/m² (at ${formatVector(p.heatFlux.maxAt)})`,
    `  ${p.note}`,
    ...pin,
  ].join("\n")
}

export const formatProbe = (p: ProbeResult): string => {
  if (!("vonMises" in p)) return formatHeatProbe(p)
  const flag = p.trusted ? "" : NOT_TRUSTED
  const why = p.trusted ? [] : [`  Why not trusted: ${p.untrustedReason}`]
  const pin = p.pinned === undefined ? [] : PIN_LINES[p.pinned]
  if ("at" in p) {
    // The region namer says where: a face, an edge, or "inside the part" for an interior point.
    const where =
      p.method === "interpolated"
        ? p.region
        : `nearest node, ${formatNumber(p.distance ?? 0)} mm away (the point is outside the part), ${p.region}`
    return [
      `Probe at ${formatVector(p.at)} (${where}${p.body === undefined ? "" : `, in ${p.body}`}):`,
      `  von Mises ${formatNumber(p.vonMises)} MPa${flag}`,
      `  principal ${p.principal.map((v) => formatNumber(v)).join(" / ")} MPa${flag}`,
      `  displacement ${formatNumber(p.displacementMagnitude)} mm (ux ${formatNumber(p.displacement[0])}, uy ${formatNumber(p.displacement[1])}, uz ${formatNumber(p.displacement[2])})`,
      `  safety factor ${p.safetyFactor === null ? "n/a (no yield strength)" : `${formatFactor(p.safetyFactor)}${flag}`}`,
      `  error indicator ${formatNumber(p.error, 2)} (relative to the part's mean stress)`,
      ...(p.temperature === undefined || p.heatFlux === undefined
        ? []
        : [heatLine(p.temperature, p.heatFlux)]),
      ...why,
      ...pin,
    ].join("\n")
  }
  const lines = [
    `Probe over ${plural(p.faces.length, "face")} (${p.faces.join(", ")})${p.body === undefined ? "" : ` of ${p.body}`}, ${p.nodes} nodes:${p.trusted ? "" : `${NOT_TRUSTED}: every node is inside an excluded singular region`}`,
    `  von Mises min ${formatNumber(p.vonMises.min)} / mean ${formatNumber(p.vonMises.mean)} / max ${formatNumber(p.vonMises.max)} MPa (max at ${formatVector(p.vonMises.maxAt)})${flag}`,
    `  displacement min ${formatNumber(p.displacementMagnitude.min)} / mean ${formatNumber(p.displacementMagnitude.mean)} / max ${formatNumber(p.displacementMagnitude.max)} mm (max at ${formatVector(p.displacementMagnitude.maxAt)})`,
    p.safetyFactor === null
      ? "  safety factor n/a (no yield strength)"
      : `  safety factor min ${formatFactor(p.safetyFactor.min)} (at ${formatVector(p.safetyFactor.minAt)})${flag}`,
    `  error indicator max ${formatNumber(p.error.max, 2)} (at ${formatVector(p.error.maxAt)}), relative to the part's mean stress`,
    ...(p.temperature === undefined
      ? []
      : [
          `  temperature min ${formatNumber(p.temperature.min)} / max ${formatNumber(p.temperature.max)} °C (max at ${formatVector(p.temperature.maxAt)})`,
        ]),
    ...why,
  ]
  if (p.trusted && p.excludedNodes > 0) {
    lines.push(
      `  ${p.excludedNodes} nodes inside excluded singular regions are left out of the stress values.`,
    )
  }
  lines.push(`  ${p.note}`)
  for (const x of pin) lines.push(x)
  return lines.join("\n")
}

const cell = (v: number | null): string => (v === null ? "n/a" : formatNumber(v))

export const formatSweep = (sweep: SweepResult): string => {
  const what =
    "item" in sweep.parameter
      ? `${sweep.parameter.item}.${sweep.parameter.field}`
      : `SolidCraft parameter ${sweep.parameter.solidcraft}`
  const header = [
    "value",
    "verdict",
    "quality",
    "min SF",
    "peak vM MPa",
    "max disp mm",
    "singularities",
  ]
  const rows = sweep.rows.map((r) =>
    r.ok
      ? [
          String(r.value),
          verdictWord(r.metrics.status, r.metrics.pass),
          r.metrics.badge,
          r.metrics.minSafetyFactor === null ? "n/a" : formatFactor(r.metrics.minSafetyFactor),
          cell(r.metrics.peakVonMises),
          cell(r.metrics.maxDisplacement),
          String(r.metrics.singularities),
        ]
      : [String(r.value), "ERROR", "-", "-", "-", "-", `${r.error.code}: ${r.error.message}`],
  )
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)))
  const line = (cells: readonly string[]) =>
    cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i] ?? 0))).join("  ")
  const failed = sweep.rows.filter((r) => !r.ok).length
  return [
    `Sweep of ${what}: ${plural(sweep.rows.length, "run")}${failed > 0 ? `, ${failed} failed` : ""} (limit ${sweep.limit} per sweep). The study itself is unchanged.`,
    line(header),
    ...rows.map(line),
    ...notSolved(sweep),
    "Peaks exclude singularities and unconverged stresses (n/a); a non-green quality row needs the same caveat as its single run.",
  ].join("\n")
}

/** "a", "a and b", "a, b and c". */
const andList = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`

/** The rows made without a solve: the study's own run reused, and runs scaled, by source. */
const notSolved = (sweep: SweepResult): string[] => {
  const ok = sweep.rows.flatMap((r) => (r.ok ? [r] : []))
  const reused = ok.filter((r) => r.basis.kind === "reused").map((r) => String(r.value))
  const scaled = new Map<string, string[]>()
  for (const r of ok)
    if (r.basis.kind === "scaled") {
      const from = String(r.basis.from)
      scaled.set(from, [...(scaled.get(from) ?? []), String(r.value)])
    }
  return [
    ...(reused.length === 0
      ? []
      : [
          `${andList(reused)} ${reused.length === 1 ? "is" : "are"} the study's up-to-date run, not solved again.`,
        ]),
    ...[...scaled].map(
      ([from, values]) =>
        `${andList(values)} ${values.length === 1 ? "is" : "are"} the ${from} run scaled (the study is linear static with one load, so every stress and displacement is proportional to it), not solved.`,
    ),
  ]
}
