import type { CaseResult, SuiteResult, SupportedResult } from "./suite.ts"
import { CALCULIX_TESTS } from "./calculix-tests.ts"
import { GRADES, GRADE_MEANING } from "./grade.ts"
import { deckCount, headline } from "./suite.ts"
import { TIMINGS_END, TIMINGS_START } from "./timings.ts"

/*
 * The published verification report: `report.json` (everything, for tools) and `REPORT.md` (the
 * tables people read, linked from the README). REPORT.md is made from report.json alone and
 * leaves out what changes from run to run without the numbers changing (dates, times, Node's
 * version), so the same results always give the same page, and a test regenerates it from the
 * committed report.json and compares (test/report-matches.test.ts).
 */

export interface ReportEnvironment {
  readonly generatedAt: string
  readonly node: string
  readonly platform: string
}

/** What report.json holds: the suite's result and where and when it ran. */
type ReportFile = SuiteResult & {
  readonly headline: string
  readonly environment: ReportEnvironment
}

export const reportJson = (result: SuiteResult, env: ReportEnvironment): string =>
  `${JSON.stringify({ headline: headline(result), environment: env, ...result }, null, 2)}\n`

/**
 * report.json read back. It is this module's own output, so only its outline is checked: a file
 * of another shape fails here rather than rendering a wrong page.
 */
const readReportJson = (text: string): ReportFile => {
  const raw: unknown = JSON.parse(text)
  if (
    typeof raw !== "object" ||
    raw === null ||
    !Array.isArray(Reflect.get(raw, "cases")) ||
    typeof Reflect.get(raw, "environment") !== "object"
  )
    throw new Error("report.json is not a verification report: run bun run bench")
  return raw as ReportFile
}

const sig = (x: number | null, digits = 5): string => {
  if (x === null) return "–"
  if (x === 0) return "0"
  const abs = Math.abs(x)
  return abs >= 1e-3 && abs < 1e6
    ? String(Number(x.toPrecision(digits)))
    : x.toExponential(digits - 1)
}

/** A signed percentage; one that rounds to zero has no minus, so 2e-16 of noise reads as 0. */
const pct = (x: number | null, digits = 2): string => {
  if (x === null) return "–"
  const size = Math.abs(100 * x).toFixed(digits)
  return `${x < 0 && Number(size) !== 0 ? "−" : "+"}${size} %`
}

const tol = (x: number) => `±${(100 * x).toFixed(x < 0.01 ? 1 : 0)} %`

const cell = (s: string) => s.replace(/\|/g, "\\|")

const row = (cells: readonly string[]) => `| ${cells.map(cell).join(" | ")} |`

/** A check's frozen rows: itself, or each of its points ("id@1", …) for a check along a path. */
const driftRows = (c: SupportedResult, check: string) =>
  c.drift?.rows.filter((r) => r.check === check || r.check.startsWith(`${check}@`)) ?? []

/** A quantity's drift from its frozen value (a path's largest): bold when it is outside the band. */
const driftCell = (c: SupportedResult, check: string): string => {
  const rows = driftRows(c, check)
  if (rows.length === 0) return "–"
  if (rows.some((r) => r.frozen === null)) return "**not frozen**"
  const d = rows.reduce((a, b) => (Math.abs(b.drift ?? 0) > Math.abs(a.drift ?? 0) ? b : a))
  const text = pct(d.drift, 3)
  return rows.every((r) => r.pass) ? text : `**${text}**`
}

/** A known failure that still fails the way its case file says. */
const knownAndHolding = (c: SupportedResult): boolean => c.knownFailure?.holds === true

/** The result cell of one quantity. */
const resultCell = (c: SupportedResult, pass: boolean): string => {
  if (pass) return "pass"
  return knownAndHolding(c) ? `known failure (${c.knownFailure?.grade ?? ""})` : "**fail**"
}

const supportedRows = (c: SupportedResult): string[] => {
  const final = c.runs[c.runs.length - 1]
  if (final === undefined) return []
  const mesh =
    final.mesh === null ? final.meshSize : `${final.meshSize} (${final.mesh.elements} el.)`
  const label = `[${c.id}](cases/${c.id}/case.json)`
  if (final.failure !== null || final.checks.length === 0) {
    return [
      row([label, "all", "–", "–", "–", "–", "–", resultCell(c, false), mesh]),
      ...c.references.map((r) =>
        row(["", r.check, sig(r.value), "–", "–", "–", "–", resultCell(c, false), ""]),
      ),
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
      driftCell(c, k.id),
      resultCell(c, k.pass && driftRows(c, k.id).every((r) => r.pass)),
      i === 0 ? mesh : "",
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
      // A passing residual is solver round-off (about 1e-7 %) that differs from run to run, so
      // the page says only that it is within the limit; report.json has the number.
      eq.value === null ? "–" : eq.status === "pass" ? "within" : `${sig(eq.value, 3)} %`,
      "–",
      "≤ 0.1 %",
      "–",
      eq.status === "pass"
        ? "pass"
        : knownAndHolding(c)
          ? `known failure (${eq.status})`
          : `**${eq.status}**`,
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
    "Drift from frozen",
    "Result",
    "Mesh",
  ]),
  row(["---", "---", "---:", "---:", "---:", "---:", "---:", "---", "---"]),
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
              "–",
              `skipped: ${c.reason}`,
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
              tol(r.tolerance),
              "–",
              `pending: ${c.reason}`,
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
    row(["Deck", "Model", "Values compared", "Largest difference", "Result"]),
    row(["---", "---", "---:", "---:", "---"]),
    ...result.decks.rows.map((r) =>
      row([
        `\`${r.deck}\``,
        r.what,
        String(r.values),
        r.failure === null ? sig(r.maxError, 3) : "–",
        r.pass ? "pass" : `**fail**${r.failure === null ? ` (${r.worst})` : `: ${r.failure}`}`,
      ]),
    ),
    "",
  ]
}

/** The tools behind the numbers, as one phrase: "CalculiX 2.22 with pastix, Gmsh 4.13.1". */
const toolsPhrase = (result: SuiteResult): string => {
  const tools = result.cases.flatMap((c) =>
    c.status === "supported" ? c.runs.flatMap((r) => (r.tools === null ? [] : [r.tools])) : [],
  )
  const phrases = [
    ...new Set(
      tools.map(
        (t) =>
          `CalculiX ${t.ccx ?? "(version unknown)"}${t.linearSolver === null ? "" : ` with ${t.linearSolver}`}, Gmsh ${t.gmsh} (OpenCASCADE ${t.occ})`,
      ),
    ),
  ].toSorted()
  return phrases.length === 0 ? "" : ` with ${phrases.join("; ")}`
}

const frozenLine = (result: SuiteResult): string => {
  const f = result.frozen
  if (f === null) return "These numbers were not held to frozen values."
  return f.held
    ? `On ${f.platform} every quantity must also stay within ±${Number((100 * f.band).toPrecision(2))} % of its frozen value (\`benchmarks/frozen.json\`), or within one unit of its last printed digit where that is wider (CalculiX prints six significant digits), so a toolchain change that moves a result is caught even inside its reference tolerance; the drift column shows how far each moved.`
    : `${f.platform} has no frozen values yet, so only the reference tolerances applied; freeze them with \`bun run bench:bless\`.`
}

const reportMarkdown = (result: SuiteResult, env: ReportEnvironment): string => {
  const supported = result.cases.filter((c): c is SupportedResult => c.status === "supported")
  const failed = supported.filter((c) => !c.pass && !knownAndHolding(c))
  const known = supported.filter((c) => (c.knownFailure ?? null) !== null)
  const out: string[] = [
    "# Loadpath verification report",
    "",
    `**${headline(result)}.** Tier 3 cross-checks against CalculiX: ${result.crossChecks.passed} of ${result.crossChecks.total} pass. ${decksLine(result)}`,
    "",
    `Generated by \`bun run bench${result.mode === "convergence" ? " --convergence" : ""}\` on ${env.platform}${toolsPhrase(result)}. Dates and timings are in \`report.json\`.`,
    "",
    `Every case runs through the product exactly as a user or agent would: a STEP file, \`geometry.import\`, geometry queries to pick faces, material, supports and loads as commands, \`study.run\`, then \`results.summary\` and \`results.probe\` (\`benchmarks/src/run.ts\`). Reference values come from the cited closed-form solutions (\`benchmarks/src/formulas.ts\`), or, for the tier 3 \`ccx-*\` cases, from the reference results shipped with CalculiX's own test decks (those cases use the cross-check tolerance, 3 %). A case passes when every quantity is within tolerance on the finest mesh (displacement 2 %, stress 5 %, from the PRD; a stress read from a design chart such as Peterson's, 10 %, the accuracy of the chart; a natural frequency or buckling factor, read from \`results.summary\`, 2 %; the supports' total reaction against the applied resultant, 0.1 %) and, for a study with a static solve, the solution passes the equilibrium check (reactions balance applied loads within 0.1 %); with \`--convergence\`, no quantity may move by more than its tolerance between the two mesh sizes. The reference tolerance is the check across platforms. ${frozenLine(result)} Known failures run like any case and are published with their numbers, but miss their reference for a reason written down with a grade (how many tolerances the worst quantity is off); they count neither as passed nor as failed while they fail with that grade, and the suite fails if one passes or changes grade. Pending cases are written down, references and tolerances included, before the feature they need exists: they count neither as passed nor as failed.`,
    "",
    "## Results",
    "",
    ...casesTable(result.cases),
    "",
  ]
  if (known.length > 0) {
    out.push(
      "## Known failures",
      "",
      `Each known failure is run on every \`bun run bench\` and graded by its worst quantity's error in multiples of that quantity's tolerance: ${GRADES.map((g) => `${g} ${GRADE_MEANING[g]}`).join("; ")}.`,
      "",
      row(["Case", "Grade", "Worst error", "Why it fails"]),
      row(["---", "---", "---:", "---"]),
    )
    for (const c of known) {
      const k = c.knownFailure
      if (k === null || k === undefined) continue
      const errors = (c.runs.at(-1)?.checks ?? []).flatMap((x) => (x.error === null ? [] : [x]))
      const worst = errors.reduce<(typeof errors)[number] | null>(
        (w, x) =>
          w === null || Math.abs(x.error ?? 0) / x.tolerance > Math.abs(w.error ?? 0) / w.tolerance
            ? x
            : w,
        null,
      )
      out.push(
        row([
          `[${c.id}](cases/${c.id}/case.json)`,
          k.holds ? k.grade : `**${k.grade}, measured ${k.measured ?? "pass"}**`,
          worst === null ? "–" : `${pct(worst.error)} (${worst.quantity})`,
          k.reason,
        ]),
      )
    }
    out.push("")
  }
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

/** REPORT.md's own sections (before the blocks other commands keep), from report.json's text. */
export const reportFromJson = (json: string): string => {
  const file = readReportJson(json)
  return reportMarkdown(file, file.environment)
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
    `**${headline(result)}.** Every case runs through the product path (STEP import, commands, \`study.run\`, \`results.probe\`) and is compared with a closed-form solution or a published benchmark value (displacement, frequency and buckling factor within 2 %, stress within 5 %, a stress read from a design chart within 10 %) or, for the \`ccx-*\` cases, with the reference results of CalculiX's own test decks (within 3 %); the equilibrium check must pass. A known failure runs and is published with its numbers, but misses its reference for a reason given in the report, graded by how many tolerances it is off. Tier 3 cross-checks against an independent CalculiX deck: ${result.crossChecks.passed} of ${result.crossChecks.total} pass. ${decksLine(result)} Full tables, mesh sizes and sources: [benchmarks/REPORT.md](benchmarks/REPORT.md). Run it with \`bun run bench\`.`,
    "",
    "| Case | Result |",
    "| --- | --- |",
    ...result.cases.map((c) => {
      const outcome =
        c.status === "pending"
          ? `pending (${c.reason})`
          : c.status === "skipped"
            ? `skipped (${c.reason})`
            : c.pass
              ? "pass"
              : knownAndHolding(c)
                ? `known failure, grade ${c.knownFailure?.grade ?? ""}`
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
