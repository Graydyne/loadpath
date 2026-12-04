import { formatDateTime } from "@loadpath/contracts"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { ExportReportMenuView } from "../src/components/report/ExportReportMenu"
import { ReportDocument, ReportToolbar } from "../src/components/report/ReportPage"
import { commandIdIn } from "../src/gallery/design-rules"
import { REPORT_STATES, type ReportState } from "../src/gallery/areas/report"

// The in-app report reads like the exported HTML (packages/report/test/rules.test.ts): the
// server's headline unchanged, neutral pass marks, formatted numbers, rows instead of subtext.

const render = (state: ReportState) =>
  renderToStaticMarkup(createElement(ReportDocument, { snap: REPORT_STATES[state] }))

const text = (html: string) =>
  html
    .replace(/<\/?strong[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

/** Text with inline styling removed, so a styled verb reads "Fails:", not "Fails :". */
const inline = (html: string) => text(html.replace(/<\/?span[^>]*>/g, ""))

const verdictOf = (html: string) =>
  /<section aria-label="Verdict"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ""

describe("report verdict", () => {
  it("prints the server's headline unchanged, naming every failing criterion", () => {
    const out = render("fail-both")
    expect(inline(verdictOf(out))).toContain(
      "Fails: displacement 0.74 mm against a 0.5 mm limit, and safety factor 1.36 against a target of 2.",
    )
    expect(verdictOf(out)).toMatch(/class="[^"]*text-fail[^"]*">Fails</)
  })

  it("colours only failing verbs", () => {
    expect(verdictOf(render("pass"))).not.toContain("text-fail")
    expect(verdictOf(render("yields"))).toMatch(/text-fail[^"]*">Yields</)
    expect(verdictOf(render("no-target"))).not.toMatch(/font-semibold/)
  })

  it("never says trusted next to stale results, and drops the red", () => {
    for (const s of ["stale-changed", "stale-failed", "stale-cancelled"] as const) {
      const v = verdictOf(render(s))
      expect(text(v)).toContain(REPORT_STATES[s].results?.staleReason ?? "?")
      expect(text(v)).not.toMatch(/Trusted/)
    }
  })
})

describe("report places", () => {
  it("names places in words, never face or edge ids, in every state", () => {
    for (const s of Object.keys(REPORT_STATES) as ReportState[]) {
      expect(text(render(s)), s).not.toMatch(/\bf\d+\b/)
      expect(text(render(s)), s).not.toMatch(/\be\d+\b/)
    }
  })
})

describe("report copy", () => {
  it("never shows a command id to a person, in any state", () => {
    for (const s of Object.keys(REPORT_STATES) as ReportState[])
      expect(commandIdIn(text(render(s))), s).toBeNull()
  })
})

describe("report header", () => {
  it("carries the Loadpath mark in mono ink", () => {
    const header = /<header[\s\S]*?<\/header>/.exec(render("pass"))?.[0] ?? ""
    expect(header).toMatch(/<svg[^>]*aria-label="Loadpath"/)
    expect(header).not.toContain("var(--agent)")
  })
})

describe("report checks", () => {
  it("formats every number, including inside server messages", () => {
    for (const s of ["pass", "solver-warnings", "not-trusted"] as const)
      expect(text(render(s))).not.toMatch(/\b26001\b|\b40213\b|0\.000123456|\de-\d/)
  })

  it("shows the mesh as part of the mesh quality row, not a line of its own", () => {
    const checks = /<ul[^>]*aria-label="Quality checks"[\s\S]*?<\/ul>/.exec(render("pass"))?.[0]
    expect(text(checks ?? "")).toContain(
      "Mesh quality Elements well shaped; 26,001 elements, 1.95 mm",
    )
    expect(text(checks ?? "")).not.toMatch(/ Mesh 26,001/)
  })

  it("keeps check marks ink; only a failure is red", () => {
    expect(render("solver-warnings")).not.toMatch(/text-pass|text-green|text-warn/)
    expect(render("not-trusted")).toMatch(/text-fail[^"]*"[^>]*aria-label="Fail"/)
  })

  it("names solver warnings in a normal row, not grey subtext", () => {
    const out = render("solver-warnings")
    expect(text(out)).toContain("Solver Trusted with caveats: CalculiX warned that")
    expect(out).not.toMatch(/block text-xs/)
  })
})

describe("report key results", () => {
  it("says each result with its limit inline, and leaves the judgment to the headline", () => {
    const t = text(render("fail-both"))
    expect(t).toContain(
      "Minimum factor of safety 1.36 against a target of 2, where the stress peaks.",
    )
    expect(t).toContain(
      "Maximum displacement 0.74 mm of a 0.5 mm limit, at the top of the upright.",
    )
    expect(t).not.toMatch(/Below target|Over limit|Within limit/)
  })
})

describe("report tables", () => {
  it("keeps tabular figures off name cells and right-aligns numeric headers", () => {
    const out = render("many-fixtures")
    const table = /<table[^>]*>[\s\S]*?Fixed-1[\s\S]*?<\/table>/.exec(out)?.[0] ?? ""
    expect(table).toMatch(/<td(?![^>]*tnum)[^>]*>Fixed-1</)
    for (const h of ["Fx", "Fy", "Fz", "Resultant"])
      expect(table).toMatch(new RegExp(`<th[^>]*text-right[^>]*>${h}</th>`))
    // Solver noise (3e-9 N on Fixed-1 in the single-fixture state) prints as 0.0, never "3e-9".
    expect(text(render("pass"))).toContain("Fixed-1 0.0 0.0 500.0 500.0")
    expect(text(out)).not.toMatch(/\de-\d/)
  })

  it("prints every reaction with the same decimals, footer rows included", () => {
    const out = render("many-fixtures")
    const table = /<table[^>]*aria-label="Reaction forces"[\s\S]*?<\/table>/.exec(out)?.[0] ?? ""
    const cells = [...table.matchAll(/<td[^>]*tnum[^>]*>([^<]+)<\/td>/g)].map((m) => m[1] ?? "")
    expect(cells.length).toBeGreaterThan(40)
    expect(new Set(cells.map((c) => c.split(".")[1]?.length ?? 0)).size).toBe(1)
  })

  it("gives the date once per day in the history, then only the time", () => {
    const table =
      /<table[^>]*aria-label="Change history"[\s\S]*?<\/table>/.exec(render("pass"))?.[0] ?? ""
    const times = [...table.matchAll(/<tr[^>]*><td[^>]*>([^<]+)<\/td>/g)].map((m) => m[1] ?? "")
    expect(times.length).toBe(6)
    expect(times.filter((x) => x.includes("2026"))).toHaveLength(1)
  })

  it("does not repeat the author down a run of history rows", () => {
    const out = render("pass")
    const table =
      /<table[^>]*>(?:(?!<\/table>)[\s\S])*Imported l-bracket[\s\S]*?<\/table>/.exec(out)?.[0] ?? ""
    const labels = [...table.matchAll(/aria-label="Set up by ([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual(["Maya Chen", "Claude (agent)", "Maya Chen"])
  })
})

// Audit #20: the report said "No pass/fail…" twice in its first lines, printed the run time in the
// machine's zone next to a UTC history, and gave its two equal actions two button styles.
describe("report says each thing once, in one format", () => {
  it("says there is no target once", () => {
    const t = text(verdictOf(render("no-target")))
    expect(t.match(/no pass\/fail/gi) ?? []).toHaveLength(1)
  })

  it("dates the run in the history's zone and format: the reader's own clock", () => {
    const out = render("pass")
    // Digits, month names and AM/PM vary with the time; the shape must be formatDateTime's.
    const shape = (t: string) =>
      t
        .replace(/\d+/g, "9")
        .replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, "Mon")
        .replace(/\b[AP]M\b/g, "AM")
    const expected = shape(formatDateTime("2026-12-02T15:04:00Z"))
    const header = text(/<header[\s\S]*?<\/header>/.exec(out)?.[0] ?? "")
    expect(shape(header)).toContain(`Run ${expected}`)
    expect(header).not.toContain("UTC")
    const history = /<table[^>]*aria-label="Change history"[\s\S]*?<\/table>/.exec(out)?.[0] ?? ""
    const first = /<tr[^>]*><td[^>]*>([^<]+)<\/td>/.exec(history)?.[1] ?? ""
    expect(shape(first)).toBe(expected)
  })

  // Dry run 4: the plot was an empty card for 0.7 s, then the page jumped as it drew. Its place
  // and shape are there from the first paint, before the result has loaded or drawn.
  it("keeps the plot's place, in the plot's shape, while its result loads", () => {
    const snap = REPORT_STATES.pass
    const results = snap.results
    if (results === null) throw new Error("fixture has no results")
    const skin = { positions: "p1", indices: "i1", faceIds: "f1", vertices: 3, triangles: 1 }
    const html = renderToStaticMarkup(
      createElement(ReportDocument, { snap: { ...snap, results: { ...results, skin } } }),
    )
    const figure = /<figure[^>]*aria-label="von Mises stress on the part"[^>]*>/.exec(html)?.[0]
    expect(figure).toContain('aria-busy="true"')
    expect(figure).toContain("h-[380px]")
    // A legend-shaped block and a part-shaped block, not an empty card.
    expect(html).toContain('data-skeleton="legend"')
    expect(html).toContain('data-skeleton="part"')
  })

  // Dry run 3: an agent's report.show swapped the page with no sign of who did it.
  it("says which agent opened the report", () => {
    const html = renderToStaticMarkup(
      createElement(ReportToolbar, {
        onBack: () => undefined,
        exportMenu: null,
        openedBy: { kind: "agent", name: "Claude" },
      }),
    )
    expect(html).toContain("Claude opened the report")
    const mine = renderToStaticMarkup(
      createElement(ReportToolbar, { onBack: () => undefined, exportMenu: null, openedBy: null }),
    )
    expect(mine).not.toContain("opened the report")
  })

  it("gives Export and Print the same button style", () => {
    const html = renderToStaticMarkup(
      createElement(ReportToolbar, {
        onBack: () => undefined,
        exportMenu: createElement(ExportReportMenuView, {
          state: { phase: "idle" },
          canExport: true,
          onExport: () => undefined,
        }),
        openedBy: null,
      }),
    )
    // The same variant and size give the same class list.
    const classOf = (label: string) =>
      [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g)].find((m) =>
        (m[2] ?? "").includes(label),
      )?.[1]
    expect(classOf("Export report")).toBeDefined()
    expect(classOf("Export report")).toBe(classOf("Print report"))
  })
})
