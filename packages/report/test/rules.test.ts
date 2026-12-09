import {
  COMMAND_VALUE_SCHEMAS,
  type StaticSummary,
  formatClockTime,
  formatDateTime,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { buildReport } from "../src"
import { CLAUDE, input, MAYA, material, snapshot, summary } from "./fixture"
import { stateInputs } from "./states"

// DESIGN.md rules the exported report must keep: the server's headline unchanged with its verb
// styled from `outcome`, colour only for warn and fail, formatted numbers, no repeated cells.

const text = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<\/?strong[^>]*>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

const withVerdict = (v: Partial<StaticSummary["verdict"]>, over: Partial<StaticSummary> = {}) =>
  buildReport(input({ summary: { ...summary, ...over, verdict: { ...summary.verdict, ...v } } }))

const headlineOf = (html: string) =>
  /<p class="headline"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ""
/** Each printed check row: its status class, its result cell's class and the result in words. */
const checkResultCells = (html: string) =>
  [
    ...(/<table class="checks[^>]*>([\s\S]*?)<\/table>/.exec(html)?.[1] ?? "").matchAll(
      /<tr class="(\w+)">\s*<td class="(\w*)">([\s\S]*?)<\/td>/g,
    ),
  ].map((m) => ({ status: m[1], cls: m[2], cell: text(m[3] ?? "").trim() }))

describe("report headline", () => {
  it("prints the server's headline unchanged, naming every failing criterion", () => {
    const headline =
      "Fails: displacement 4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2."
    const out = withVerdict({ outcome: "fails", pass: false, headline })
    expect(text(headlineOf(out)).trim()).toBe(headline)
    expect(headlineOf(out)).toMatch(/<strong class="fail">Fails<\/strong>/)
  })

  it("colours the verb red for fails and yields only", () => {
    const yields = withVerdict({
      outcome: "yields",
      pass: false,
      headline: "Yields: safety factor 0.8, below 1.",
    })
    expect(headlineOf(yields)).toMatch(/<strong class="fail">Yields<\/strong>/)
    const holds = withVerdict({
      outcome: "holds",
      pass: true,
      headline: "Holds: safety factor 2.5 against a target of 2.",
    })
    expect(headlineOf(holds)).toMatch(/<strong>Holds<\/strong>/)
    expect(headlineOf(holds)).not.toContain("fail")
    const unchecked = withVerdict({
      outcome: "unchecked",
      pass: null,
      headline: "No pass/fail criteria set: minimum safety factor 5.41.",
    })
    expect(headlineOf(unchecked)).not.toMatch(/<strong|class="fail"/)
  })
})

describe("report notes", () => {
  it("says the printed-material caveat once, as the server wrote it", () => {
    const note = "PLA is printed: it is weaker across its layers than these properties assume."
    const out = buildReport(
      input({
        snapshot: { ...snapshot, material: { ...material, printed: true } },
        summary: { ...summary, verdict: { ...summary.verdict, notes: [note] } },
      }),
    )
    expect(text(out).match(/weaker across/g)).toHaveLength(1)
  })
})

describe("report checks", () => {
  it("formats numbers inside check messages", () => {
    const out = buildReport(
      input({
        summary: {
          ...summary,
          quality: {
            badge: "amber",
            checks: [
              {
                id: "mesh",
                status: "warn",
                message: "1.5% of 26001 elements are poorly shaped (quality 0.123456789).",
                value: 1.5,
              },
            ],
          },
        },
      }),
    )
    expect(text(out)).not.toMatch(/\b26001\b|0\.123456789/)
    expect(text(out)).toContain("1.5% of 26,001 elements are poorly shaped (quality 0.1235).")
  })

  it("never turns a small decimal in a message into exponent notation", () => {
    const out = buildReport(
      input({
        summary: {
          ...summary,
          quality: {
            badge: "amber",
            checks: [{ id: "solver", status: "warn", message: "Jacobian below 0.000123456." }],
          },
        },
      }),
    )
    expect(text(out)).toContain("Jacobian below 0.0001235.")
  })

  it("puts the mesh size in the mesh quality row, not a separate line", () => {
    const checks = /<table class="checks[^>]*>([\s\S]*?)<\/table>/.exec(buildReport(input()))?.[1]
    expect(text(checks ?? "")).toMatch(/Mesh quality Elements well shaped; 29,877 elements, 2 mm/)
  })

  it("says each check's result in a word; only a failure is red, and never red alone", () => {
    const failed = stateInputs().find(([name]) => name === "not-trusted")?.[1]
    if (failed === undefined) throw new Error("the not-trusted state is missing")

    for (const r of [
      ...checkResultCells(buildReport(input())),
      ...checkResultCells(buildReport(failed)),
    ]) {
      expect(r.cell).toMatch(/^[✓!✕] (Pass|Warning|Fail)$/)
      expect(r.cls).toBe(r.status === "fail" ? "fail" : "")
    }
    expect(checkResultCells(buildReport(failed)).map((r) => r.cell)).toContain("✕ Fail")
  })

  it("names solver warnings", () => {
    const out = buildReport(
      input({
        summary: {
          ...summary,
          quality: {
            badge: "amber",
            checks: [
              ...summary.quality.checks,
              {
                id: "solver",
                status: "warn",
                message: "Trusted with caveats: CalculiX warned that a load has no area.",
                value: 1,
              },
            ],
          },
        },
      }),
    )
    expect(text(out)).toContain(
      "Solver Trusted with caveats: CalculiX warned that a load has no area.",
    )
  })
})

describe("report copy", () => {
  it("never shows a command id to a person, in any state", () => {
    const ids = Object.keys(COMMAND_VALUE_SCHEMAS)
    for (const [name, state] of stateInputs()) {
      const readable = text(buildReport(state))
      for (const id of ids) expect(readable, `${name}: ${id}`).not.toContain(id)
    }
  })
})

describe("report header", () => {
  it("carries the Loadpath mark, mono in the report's ink, drawn as vectors", () => {
    const head = /<header class="doc-head">[\s\S]*?<\/header>/.exec(buildReport(input()))?.[0] ?? ""
    expect(head).toMatch(
      /<span class="logo" role="img" aria-label="Loadpath"\s*><svg[^>]*viewBox="0 0 24 24"/,
    )
    const fills = [...head.matchAll(/<path[^>]*fill="([^"]+)"/g)].map((m) => m[1])
    expect(fills).toEqual(["var(--text)", "var(--text)"])
  })
})

describe("report places", () => {
  // The server's rule (apps/server/test/helpers.ts FACE_ID) for everything a person reads,
  // extended to edge ids: places are words ("the sharp edge by the right hole in the base"), never "f12" or "e14".
  it("names places in words, never face or edge ids", () => {
    const readable = text(buildReport(input()).replace(/<span class="hash">[^<]*<\/span>/g, ""))
    expect(readable).not.toMatch(/\bf\d+\b/)
    expect(readable).not.toMatch(/\be\d+\b/)
  })
})

/** The history's test time at `minute` past 14:00 UTC. */
const minuteAt = (minute: number) => `2026-12-02T14:${String(minute).padStart(2, "0")}:00Z`

describe("report tables", () => {
  it("prints solver noise in reactions as zero, not in exponent notation", () => {
    const out = buildReport(
      input({
        summary: {
          ...summary,
          reactions: [{ itemId: "s", name: "Fixed-1", force: [3e-9, -2e-8, 500], magnitude: 500 }],
        },
      }),
    )
    expect(text(out)).toMatch(/Fixed-1 0\.0 0\.0 500\.0 500\.0/)
    expect(out).not.toMatch(/e-\d/)
  })

  it("lists inputs flagged as implausible when the run started as warnings (spec 51)", () => {
    const flagged = "E is 68.9 MPa, a thousandth of any aluminium."
    const out = text(buildReport(input({ snapshot: { ...snapshot, flagged: [flagged] } })))
    expect(out).toContain(`Warnings still standing ${flagged}`)
    expect(text(buildReport(input()))).not.toContain("Warnings still standing")
  })

  it("does not repeat the author down a run of history rows", () => {
    const out = buildReport(input())
    const rows = /<table class="history"[\s\S]*?<\/table>/.exec(out)?.[0] ?? ""
    // Maya's first two entries, then Claude's two: each name once per run.
    const names = [
      ...rows.matchAll(/class="author \w+"\s*><svg[^>]*>[\s\S]*?<\/svg>([^<]+)</g),
    ].map((m) => m[1])
    expect(names.slice(0, 4)).toEqual([MAYA.name, CLAUDE.name, MAYA.name, "Codex"])
  })

  it("gives the date once per day in the history, then only the time", () => {
    const rows = /<table class="history"[\s\S]*?<\/table>/.exec(buildReport(input()))?.[0] ?? ""
    const times = [...rows.matchAll(/<td class="when">([^<]+)<\/td>/g)].map((m) => m[1] ?? "")
    // In the reader's own clock: the full date once, then the time of day.
    expect(times).toEqual([
      formatDateTime(minuteAt(10)),
      ...[13, 16, 19, 22, 25, 28].map((m) => formatClockTime(minuteAt(m))),
    ])
  })

  it("writes every time in the reader's own clock: the document block's and the history's", () => {
    const out = buildReport(input())
    const date = /Report date<\/th>\s*<td>([^<]+)<\/td>/.exec(out)?.[1] ?? ""
    expect(date).toBe(formatDateTime("2026-12-02T15:04:00Z"))
    expect(out).toContain("<th>Time</th>")
  })

  it("prints a file hash only when it is a real sha256", () => {
    const geometry = snapshot.geometry
    if (geometry === null) throw new Error("the fixture has a part")
    const fake = { ...snapshot, geometry: { ...geometry, sha256: "mock-4-0" } }
    const out = buildReport(input({ snapshot: fake }))
    expect(out).not.toContain("mock-4-0")
    expect(text(out)).not.toMatch(/sha256 mock/)
    expect(buildReport(input())).toContain(snapshot.geometry?.sha256 ?? "?")
  })

  it("describes each change in words, never as a command", () => {
    const rows = /<table class="history"[\s\S]*?<\/table>/.exec(buildReport(input()))?.[0] ?? ""
    expect(rows).not.toContain("<code>")
    expect(text(rows)).not.toMatch(/geometry\.import|selection\.name|path:|target:/)
    expect(text(rows)).toContain("l-bracket.step")
  })

  it("prints every reaction with the same decimals, footer rows included", () => {
    const out = buildReport(input())
    const table = /<table class="reactions"[\s\S]*?<\/table>/.exec(out)?.[0] ?? ""
    const cells = [...table.matchAll(/<td class="n">([^<]+)<\/td>/g)].map((m) => m[1] ?? "")
    expect(cells.length).toBeGreaterThan(8)
    expect(new Set(cells.map((c) => c.split(".")[1]?.length ?? 0))).toEqual(new Set([1]))
  })

  it("keeps every text colour at AA contrast on paper: no faint ink for text", () => {
    const css = /<style>([\s\S]*?)<\/style>/.exec(buildReport(input()))?.[1] ?? ""
    expect(css).not.toMatch(/(?<!-)color: var\(--text-faint\)/)
  })

  it("keeps each material property on one line", () => {
    const out = buildReport(input())
    expect(out).toMatch(/<span class="fact">density 2\.713 g\/cm³\.<\/span>/)
    expect(out).toMatch(/\.fact \{[^}]*white-space: nowrap/)
  })

  it("prints mesh counts exactly, not rounded to significant digits", () => {
    expect(text(buildReport(input()))).toContain("48,213 nodes · 29,877 elements")
  })

  it("right-aligns numeric headers with their columns", () => {
    const out = buildReport(input())
    const reactions = /<table class="reactions"[\s\S]*?<\/thead>/.exec(out)?.[0] ?? ""
    for (const h of ["Fx", "Fy", "Fz", "Resultant"])
      expect(reactions).toContain(`<th class="n">${h}</th>`)
  })

  it("never mutes table headers or footers into grey labels", () => {
    const out = buildReport(input())
    expect(out).not.toMatch(/\bth \{[^}]*color: var\(--text-dim\)/)
    expect(out).not.toMatch(/tfoot td \{[^}]*color: var\(--text-dim\)/)
  })
})
