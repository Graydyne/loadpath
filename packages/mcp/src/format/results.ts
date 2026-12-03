import type { ProbeResult, ResultSummary, SuggestedFix, SweepResult } from "@loadpath/contracts"
import { magnitude, num, plural, point } from "./numbers.ts"

/*
 * Results text. Principle 1 and the PRD guardrail: every results response starts with the
 * verdict and the quality status, so an agent cannot read a number without them.
 */

const verdictWord = (s: ResultSummary): string =>
  s.status === "refused"
    ? "REFUSED"
    : s.verdict.pass === true
      ? "PASS"
      : s.verdict.pass === false
        ? "FAIL"
        : "NO PASS/FAIL (no criteria set)"

/** The line every results response starts with. */
export const verdictLine = (s: ResultSummary): string =>
  `${verdictWord(s)}, quality ${s.quality.badge}. ${s.verdict.headline}`

const QUOTE_RULE =
  "Quote every number together with this quality status; say which checks warned and why."

export interface SummaryOptions {
  /** Add the line that tells an agent how to quote the numbers (default true). */
  readonly forAgent?: boolean
}

/**
 * The command a summary suggests, for agents. Only this formatter prints it: the summary's
 * sentences are for people and never name commands.
 */
const fixLine = (fix: SuggestedFix): string => `Fix: ${JSON.stringify(fix)}`

export const formatSummary = (s: ResultSummary, options: SummaryOptions = {}): string => {
  const lines = [verdictLine(s)]
  lines.push("Quality checks:")
  const width = Math.max(...s.quality.checks.map((c) => c.id.length))
  for (const c of s.quality.checks) {
    lines.push(`  ${c.status.padEnd(4)}  ${c.id.padEnd(width)}  ${c.message}`)
    if (c.fix !== undefined) lines.push(`${" ".repeat(width + 10)}${fixLine(c.fix)}`)
  }
  if (s.verdict.detail !== "") lines.push(`Detail: ${s.verdict.detail}`)
  for (const note of s.verdict.notes) lines.push(`Note: ${note}`)
  if (s.verdict.fix !== undefined) lines.push(fixLine(s.verdict.fix))
  if (s.status === "refused") {
    lines.push(
      "No stress or safety factor is reported for a refused run. Fix the cause above and run again.",
    )
    return lines.join("\n")
  }
  const vm = s.peaks.vonMises
  const solverWarned = s.quality.checks.some((c) => c.id === "solver" && c.status !== "pass")
  const trust = vm.trusted
    ? solverWarned
      ? "  TRUSTED WITH CAVEATS (see the solver check)"
      : ""
    : "  NOT TRUSTED"
  const sf = s.peaks.safetyFactor
  const d = s.peaks.displacement
  lines.push("Peaks:")
  lines.push(
    vm.value === null
      ? "  von Mises      not reported (no trusted peak: see the singularity check)"
      : `  von Mises      ${num(vm.value)} MPa at ${vm.region} ${point(vm.at)}${trust}`,
  )
  lines.push(
    d.value === null
      ? "  displacement   not reported"
      : `  displacement   ${num(d.value)} mm at ${d.region} ${point(d.at)}`,
  )
  lines.push(
    sf.min === null
      ? "  safety factor  not available (the material has no yield strength, or no trusted stress)"
      : `  safety factor  ${num(sf.min)} minimum${sf.target === null ? "" : ` (target ${num(sf.target)})`} at ${point(sf.at)}`,
  )
  if (s.singularities.length > 0) {
    lines.push("Singularities, left out of the peaks:")
    for (const g of s.singularities) {
      lines.push(`  ${g.region} (+${num(g.growthPct)}% when refined). ${g.why} ${g.advice}`)
      if (g.fix !== undefined) lines.push(`    ${fixLine(g.fix)}`)
    }
  }
  if (s.reactions.length > 0) {
    lines.push(
      `Reactions: ${s.reactions
        .map((r) => `${r.name} [${r.itemId}] ${num(r.magnitude)} N ${point(r.force)}`)
        .join("; ")}. Applied total ${num(magnitude(s.appliedTotal))} N.`,
    )
  }
  lines.push(
    `Mesh: ${s.mesh.elements} elements, ${s.mesh.nodes} nodes, global size ${num(s.mesh.size)} mm.`,
  )
  if (s.quality.badge !== "green" && options.forAgent !== false) lines.push(QUOTE_RULE)
  return lines.join("\n")
}

const NOT_TRUSTED = "  NOT TRUSTED"

export const formatProbe = (p: ProbeResult): string => {
  const flag = p.trusted ? "" : NOT_TRUSTED
  const why = p.trusted ? [] : [`  Why not trusted: ${p.untrustedReason}`]
  if ("at" in p) {
    const where =
      p.method === "interpolated"
        ? `inside the part, ${p.region}`
        : `nearest node, ${num(p.distance ?? 0)} mm away (the point is outside the part), ${p.region}`
    return [
      `Probe at ${point(p.at)} (${where}):`,
      `  von Mises ${num(p.vonMises)} MPa${flag}`,
      `  principal ${p.principal.map(num).join(" / ")} MPa${flag}`,
      `  displacement ${num(p.displacementMagnitude)} mm (ux ${num(p.displacement[0])}, uy ${num(p.displacement[1])}, uz ${num(p.displacement[2])})`,
      `  safety factor ${p.safetyFactor === null ? "n/a (no yield strength)" : `${num(p.safetyFactor)}${flag}`}`,
      ...why,
    ].join("\n")
  }
  const lines = [
    `Probe over ${plural(p.faces.length, "face")} (${p.faces.join(", ")}), ${p.nodes} nodes:${p.trusted ? "" : `${NOT_TRUSTED}: every node is inside an excluded singular region`}`,
    `  von Mises min ${num(p.vonMises.min)} / mean ${num(p.vonMises.mean)} / max ${num(p.vonMises.max)} MPa (max at ${point(p.vonMises.maxAt)})${flag}`,
    `  displacement min ${num(p.displacementMagnitude.min)} / mean ${num(p.displacementMagnitude.mean)} / max ${num(p.displacementMagnitude.max)} mm (max at ${point(p.displacementMagnitude.maxAt)})`,
    p.safetyFactor === null
      ? "  safety factor n/a (no yield strength)"
      : `  safety factor min ${num(p.safetyFactor.min)} (at ${point(p.safetyFactor.minAt)})${flag}`,
    ...why,
  ]
  if (p.trusted && p.excludedNodes > 0) {
    lines.push(
      `  ${p.excludedNodes} nodes inside excluded singular regions are left out of the stress values.`,
    )
  }
  lines.push(`  ${p.note}`)
  return lines.join("\n")
}

const cell = (v: number | null): string => (v === null ? "n/a" : num(v))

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
          r.status === "refused"
            ? "REFUSED"
            : r.pass === true
              ? "PASS"
              : r.pass === false
                ? "FAIL"
                : "-",
          r.badge,
          cell(r.minSafetyFactor),
          cell(r.peakVonMises),
          cell(r.maxDisplacement),
          String(r.singularities),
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
    "Peaks exclude singularities; a non-green quality row needs the same caveat as its single run.",
  ].join("\n")
}
