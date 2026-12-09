import type { CaseResult, SuiteResult, SupportedResult } from "./suite.ts"
import { CALCULIX_TESTS } from "./calculix-tests.ts"
import { deckCount, headline } from "./suite.ts"
import { TIMINGS_END, TIMINGS_START } from "./timings.ts"

/*
 * The published verification report: `report.json` (everything, for tools) and `REPORT.md` (the
 * tables people read, linked from the README).
 */

export interface ReportEnvironment {
  readonly generatedAt: string
  readonly node: string
  readonly platform: string
}

export const reportJson = (result: SuiteResult, env: ReportEnvironment): string =>
  `${JSON.stringify({ headline: headline(result), environment: env, ...result }, null, 2)}\n`

const sig = (x: number | null, digits = 5): string => {
  if (x === null) return "–"
  if (x === 0) return "0"
  const abs = Math.abs(x)
  return abs >= 1e-3 && abs < 1e6
    ? String(Number(x.toPrecision(digits)))
    : x.toExponential(digits - 1)
}

const pct = (x: number | null, digits = 2): string =>
  x === null ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(100 * x).toFixed(digits)} %`

const tol = (x: number) => `±${(100 * x).toFixed(x < 0.01 ? 1 : 0)} %`

const cell = (s: string) => s.replace(/\|/g, "\\|")

const row = (cells: readonly string[]) => `| ${cells.map(cell).join(" | ")} |`

const supportedRows = (c: SupportedResult): string[] => {
  const final = c.runs[c.runs.length - 1]
  if (final === undefined) return []
  const mesh =
    final.mesh === null ? final.meshSize : `${final.meshSize} (${final.mesh.elements} el.)`
  const time = `${final.seconds.toFixed(1)} s`
  const label = `[${c.id}](cases/${c.id}/case.json)`
  if (final.failure !== null || final.checks.length === 0) {
    return [
      row([label, "all", "–", "–", "–", "–", "**fail**", mesh, time]),
      ...c.references.map((r) => row(["", r.check, sig(r.value), "–", "–", "–", "fail", "", ""])),
    ]
  }
  const rows = final.checks.map((k, i) =>
    row([
      i === 0 ? label : "",
      k.quantity,
      sig(k.reference),
      sig(k.computed),
      pct(k.error),
      tol(k.tolerance),
      k.pass ? "pass" : "**fail**",
      i === 0 ? mesh : "",
      i === 0 ? time : "",
    ]),
  )
  const eq = final.equilibrium
  // A frequency study has no static solve, so no reactions to balance.
  if (eq === null) return rows
  rows.push(
    row([
      "",
      "Equilibrium: reactions balance loads",
      "≤ 0.1 %",
      eq.value === null ? "–" : `${sig(eq.value, 3)} %`,
      "–",
      "≤ 0.1 %",
      eq.status === "pass" ? "pass" : `**${eq.status}**`,
      "",
      "",
    ]),
  )
  return rows
}

const casesTable = (cases: readonly CaseResult[]): string[] => [
  row([
    "Case",
    "Quantity",
    "Reference",
    "Computed",
    "Error",
    "Tolerance",
    "Result",
    "Mesh",
    "Time",
  ]),
  row(["---", "---", "---:", "---:", "---:", "---:", "---", "---", "---:"]),
  ...cases.flatMap((c) =>
    c.status === "supported"
      ? supportedRows(c)
      : c.status === "skipped"
        ? [
            row([
              `[${c.id}](cases/${c.id}/case.json)`,
              "all",
              "–",
              "–",
              "–",
              "–",
              `skipped: ${c.reason}`,
              "–",
              "–",
            ]),
          ]
        : c.references.map((r, i) =>
            row([
              i === 0 ? `[${c.id}](cases/${c.id}/case.json)` : "",
              r.quantity,
              sig(r.value),
              "–",
              "–",
              "–",
              `pending: ${c.requires}`,
              "–",
              "–",
            ]),
          ),
  ),
]

const decksLine = (result: SuiteResult): string => {
  if (result.decks === null) return "CalculiX test-suite decks were not run."
  if ("unavailable" in result.decks) {
    return `CalculiX test-suite decks could not be loaded (${result.decks.unavailable}).`
  }
  const { passed, total } = deckCount(result)
  return `CalculiX's own test decks run with Loadpath's ccx: ${passed} of ${total} match their reference results.`
}

const decksSection = (result: SuiteResult): string[] => {
  if (result.decks === null || !("rows" in result.decks)) return []
  return [
    "## Tier 3: CalculiX's own test suite",
    "",
    `The linear static solid decks of CalculiX's test suite whose loads and supports Loadpath also has, run unchanged with the \`ccx\` binary Loadpath ships and read back by \`benchmarks/src/calculix-tests.ts\`. Every printed value (displacements, reaction forces, stresses at integration points) is compared with the \`.dat.ref\` file shipped with the deck; the difference is relative to the largest reference value of its column. This checks the binary and the \`.dat\` reading, not Loadpath's model setup: that is what the \`ccx-*\` cases above do, with the same models built through Loadpath commands. The decks are not copied into this repository: \`bun run bench\` downloads [the official archive](${CALCULIX_TESTS.url}) and checks its SHA-256 (\`${CALCULIX_TESTS.sha256}\`). Tolerance ±3 %.`,
    "",
    row(["Deck", "Model", "Values compared", "Largest difference", "Result", "Time"]),
    row(["---", "---", "---:", "---:", "---", "---:"]),
    ...result.decks.rows.map((r) =>
      row([
        `\`${r.deck}\``,
        r.what,
        String(r.values),
        r.failure === null ? sig(r.maxError, 3) : "–",
        r.pass ? "pass" : `**fail**${r.failure === null ? ` (${r.worst})` : `: ${r.failure}`}`,
        `${r.seconds.toFixed(1)} s`,
      ]),
    ),
    "",
  ]
}

export const reportMarkdown = (result: SuiteResult, env: ReportEnvironment): string => {
  const supported = result.cases.filter((c): c is SupportedResult => c.status === "supported")
  const failed = supported.filter((c) => !c.pass)
  const out: string[] = [
    "# Loadpath verification report",
    "",
    `**${headline(result)}.** Tier 3 cross-checks against CalculiX: ${result.crossChecks.passed} of ${result.crossChecks.total} pass. ${decksLine(result)}`,
    "",
    `Generated by \`bun run bench${result.mode === "convergence" ? " --convergence" : ""}\` on ${env.generatedAt.slice(0, 10)} (${env.platform}, Node ${env.node}); the suite took ${result.seconds.toFixed(0)} s.`,
    "",
    "Every case runs through the product exactly as a user or agent would: a STEP file, `geometry.import`, geometry queries to pick faces, material, supports and loads as commands, `study.run`, then `results.summary` and `results.probe` (`benchmarks/src/run.ts`). Reference values come from the cited closed-form solutions (`benchmarks/src/formulas.ts`), or, for the tier 3 `ccx-*` cases, from the reference results shipped with CalculiX's own test decks (those cases use the cross-check tolerance, 3 %). A case passes when every quantity is within tolerance on the finest mesh (displacement 2 %, stress 5 %, from the PRD; a natural frequency or buckling factor, read from `results.summary`, 2 %; the supports' total reaction against the applied resultant, 0.1 %) and, for a study with a static solve, the solution passes the equilibrium check (reactions balance applied loads within 0.1 %); with `--convergence`, no quantity may move by more than its tolerance between the two mesh sizes. Cases that need an analysis type Loadpath does not have yet are listed as pending: they count neither as passed nor as failed.",
    "",
    "## Results",
    "",
    ...casesTable(result.cases),
    "",
  ]
  if (failed.length > 0) {
    out.push("## Why cases fail", "")
    for (const c of failed) {
      out.push(`- **${c.id}**: ${c.reasons.join("; ")}`)
    }
    out.push("")
  }
  const converged = supported.filter((c) => c.convergence !== null)
  if (converged.length > 0) {
    out.push(
      "## Mesh convergence",
      "",
      "Each case solved at two mesh sizes; the change is (fine − coarse) / fine.",
      "",
      row(["Case", "Quantity", "Coarse mesh", "Coarse value", "Fine mesh", "Fine value", "Change"]),
      row(["---", "---", "---", "---:", "---", "---:", "---:"]),
    )
    for (const c of converged) {
      const coarse = c.runs[c.runs.length - 2]
      const fine = c.runs[c.runs.length - 1]
      for (const [i, k] of (c.convergence ?? []).entries()) {
        out.push(
          row([
            i === 0 ? c.id : "",
            k.id,
            i === 0 ? (coarse?.meshSize ?? "") : "",
            sig(k.coarse),
            i === 0 ? (fine?.meshSize ?? "") : "",
            sig(k.fine),
            pct(k.change),
          ]),
        )
      }
    }
    out.push("")
  }
  const probed = supported.filter((c) => c.runs.some((r) => r.errorProbe !== null))
  if (probed.length > 0) {
    out.push(
      "## Error estimate under refinement",
      "",
      "The Zienkiewicz–Zhu error indicator (`results.probe` error, relative to the part's mean stress) at every mesh size, at the case's probe point (`plate-hole-kt`: the hole edge) or as the whole part's peak (`plate-hole-kt-peak`, uniform mesh). It must fall each time the mesh is refined.",
      "",
      row(["Case", "Quantity", "Mesh", "Error indicator"]),
      row(["---", "---", "---", "---:"]),
    )
    for (const c of probed) {
      for (const [i, r] of c.runs.entries()) {
        out.push(
          row([i === 0 ? c.id : "", i === 0 ? "error probe" : "", r.meshSize, sig(r.errorProbe)]),
        )
      }
    }
    out.push("")
  }
  const crossed = supported.filter((c) => c.crossCheck !== null)
  if (crossed.length > 0) {
    out.push(
      "## Tier 3: cross-checks against CalculiX",
      "",
      "The finest mesh of the case is solved again from an independent CalculiX deck that uses CalculiX's own keywords for the same model (`*BOUNDARY` on the symmetry or clamp planes, `*DLOAD` pressure on element faces, `*DLOAD GRAV`), and read back with a separate `.frd` parser (`benchmarks/src/crosscheck.ts`). Loadpath's values come from `results.probe` at the same mesh node and from `results.summary`. Tolerance ±3 %.",
      "",
      row(["Case", "Quantity", "Loadpath", "CalculiX", "Difference", "Result"]),
      row(["---", "---", "---:", "---:", "---:", "---"]),
    )
    for (const c of crossed) {
      const x = c.crossCheck
      if (x === null) continue
      if (x.failure !== null) {
        out.push(row([c.id, "all", "–", "–", "–", `**fail**: ${x.failure}`]))
        continue
      }
      for (const [i, q] of x.quantities.entries()) {
        out.push(
          row([
            i === 0 ? c.id : "",
            q.quantity,
            sig(q.loadpath),
            sig(q.calculix),
            pct(q.error, 3),
            q.pass ? "pass" : "**fail**",
          ]),
        )
      }
    }
    out.push("")
  }
  for (const x of decksSection(result)) out.push(x)
  out.push("## Cases and reference solutions", "")
  for (const c of result.cases) {
    out.push(`### ${c.title}`, "", c.summary, "")
    const seen = new Set<string>()
    for (const r of c.references) {
      const key = `${r.formula}:${JSON.stringify(r.args)}`
      if (seen.has(key)) continue
      seen.add(key)
      const inputs = Object.entries(r.args)
        .map(([k, v]) => `${k} = ${v}`)
        .join(", ")
      out.push(
        `- ${r.text}${inputs === "" ? "" : `, with ${inputs}`}: **${sig(r.value)}**. ${r.source}.`,
      )
    }
    out.push("")
  }
  out.push("Units: mm, N, MPa, tonne/mm³, mm/s².", "")
  return out.join("\n")
}

export const SIMJEB_START = "<!-- simjeb:start -->"
export const SIMJEB_END = "<!-- simjeb:end -->"

/**
 * Sections of REPORT.md that other commands write (`bun run bench:simjeb`, `bun run bench:timings`),
 * each between its own markers, so a rewrite of the rest keeps them.
 */
export interface Markers {
  readonly start: string
  readonly end: string
}
export const SIMJEB: Markers = { start: SIMJEB_START, end: SIMJEB_END }
export const TIMINGS: Markers = { start: TIMINGS_START, end: TIMINGS_END }
/** The re-import section, written by `bun run bench:rematch --publish` (rematch.ts). */
export const REMATCH: Markers = { start: "<!-- rematch:start -->", end: "<!-- rematch:end -->" }

/** The block between `markers` in a report, markers included, or "" when there is none. */
export const markedBlock = (report: string, markers: Markers): string => {
  const start = report.indexOf(markers.start)
  const end = report.indexOf(markers.end)
  return start < 0 || end < start ? "" : report.slice(start, end + markers.end.length)
}

/** `report` with its block between `markers` replaced by `block` (appended when it has none). */
export const withMarkedBlock = (report: string, markers: Markers, block: string): string => {
  if (block === "") return report
  const old = markedBlock(report, markers)
  return old === "" ? `${report.trimEnd()}\n\n${block}\n` : report.replace(old, () => block)
}

/** The SimJEB block of a report (written by `bun run bench:simjeb`), or "" when there is none. */
export const simjebBlock = (report: string): string => markedBlock(report, SIMJEB)

/** `report` with its SimJEB block replaced by `block` (appended when it has none). */
export const withSimjebBlock = (report: string, block: string): string =>
  withMarkedBlock(report, SIMJEB, block)

/** A rewritten report that keeps every block another command wrote into `previous`. */
export const keepingBlocks = (report: string, previous: string): string =>
  [TIMINGS, SIMJEB, REMATCH].reduce(
    (out, markers) => withMarkedBlock(out, markers, markedBlock(previous, markers)),
    report,
  )

const README_START = "<!-- verification:start -->"
const README_END = "<!-- verification:end -->"

/** The README's verification section: the pass count and one line per case. */
const readmeSection = (result: SuiteResult): string => {
  const lines = [
    README_START,
    `**${headline(result)}.** Every case runs through the product path (STEP import, commands, \`study.run\`, \`results.probe\`) and is compared with a closed-form solution (displacement, frequency and buckling factor within 2 %, stress within 5 %) or, for the \`ccx-*\` cases, with the reference results of CalculiX's own test decks (within 3 %); the equilibrium check must pass. Tier 3 cross-checks against an independent CalculiX deck: ${result.crossChecks.passed} of ${result.crossChecks.total} pass. ${decksLine(result)} Full tables, mesh sizes and sources: [benchmarks/REPORT.md](benchmarks/REPORT.md). Run it with \`bun run bench\`.`,
    "",
    "| Case | Result |",
    "| --- | --- |",
    ...result.cases.map((c) => {
      const outcome =
        c.status === "not-supported"
          ? `pending (needs ${c.requires})`
          : c.status === "skipped"
            ? `skipped (${c.reason})`
            : c.pass
              ? "pass"
              : "**fail**"
      return `| ${c.title} | ${outcome} |`
    }),
    README_END,
  ]
  return lines.join("\n")
}

/** Replace the marked verification section of a README; null when the markers are missing. */
export const updateReadme = (readme: string, result: SuiteResult): string | null => {
  const start = readme.indexOf(README_START)
  const end = readme.indexOf(README_END)
  if (start < 0 || end < start) return null
  return readme.slice(0, start) + readmeSection(result) + readme.slice(end + README_END.length)
}
