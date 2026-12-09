import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { buildReport, reportModel } from "@loadpath/report"
import { stateInputs } from "../../../packages/report/test/states"
import { ReportBody } from "../src/components/report/ReportPage"

// The exported report and the app's report page once wrote the same sentences separately and
// drifted (check lines, key results, table decimals, item titles, history). Both now render one
// model; for every report state, each section's rows read the same in both.

const text = (html: string) =>
  html
    // Status marks and author glyphs are pictures (an icon in the app, a glyph in the file).
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<span[^>]*role="img"[^>]*>[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()

/** The element carrying `aria-label="<label>"`, up to its closing tag. */
const block = (html: string, label: string): string => {
  const open = new RegExp(`<(\\w+)[^>]*aria-label="${label}"[^>]*>`).exec(html)
  if (!open) return ""
  const tag = open[1] ?? ""
  const end = html.indexOf(`</${tag}>`, open.index)
  return html.slice(open.index, end)
}

/** The text of each row (list item or table row) inside the labelled element. */
const rows = (html: string, label: string): string[] =>
  [...block(html, label).matchAll(/<(li|tr)[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => text(m[2] ?? ""))

const SECTIONS = ["Key results", "Reaction forces", "Setup", "Mesh", "Change history"]

/**
 * Each check's name and reason. Printed, a check's result is a word in its own column (paper may
 * be greyscale); on screen it is the status icon, so that cell is left out.
 */
const checkRows = (html: string): string[] =>
  [...block(html, "Quality checks").matchAll(/<(li|tr)[^>]*>([\s\S]*?)<\/\1>/g)]
    .map((m) => m[2] ?? "")
    .filter((row) => !row.includes("<th"))
    .map((row) => text(withoutResult(row)))
/** A printed check row without its first (result) cell; a screen row as it is. */
const withoutResult = (row: string) => row.replace(/^\s*<td[^>]*>[\s\S]*?<\/td>/, "")

describe.each(stateInputs())("report state %s", (_name, input) => {
  const file = buildReport(input)
  const page = renderToStaticMarkup(createElement(ReportBody, { model: reportModel(input) }))

  it.each(SECTIONS)("writes the %s rows as the exported file does", (label) => {
    expect(rows(page, label)).toEqual(rows(file, label))
  })

  it("names each quality check and its reason as the exported file does", () => {
    expect(checkRows(page)).toEqual(checkRows(file))
    expect(checkRows(file)).toHaveLength(input.summary.quality.checks.length)
  })

  it("finds the sections it compares", () => {
    expect(text(block(file, "Headline"))).not.toBe("")
    expect(rows(file, "Quality checks").length).toBeGreaterThan(0)
    expect(rows(file, "Setup").length).toBeGreaterThan(5)
    expect(rows(file, "Change history").length).toBeGreaterThan(5)
  })

  it("writes the verdict and the singularities as the exported file does", () => {
    for (const label of ["Headline", "Verdict detail", "Stress singularities"])
      expect(text(block(page, label)), label).toBe(text(block(file, label)))
  })
})
