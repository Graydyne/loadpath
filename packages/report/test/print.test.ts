import { describe, expect, it } from "vitest"
import {
  LABELS,
  PAPER_MM,
  STATUS_WORD,
  exportReport,
  figureCaption,
  headlineText,
  reportModel,
  verdictDetail,
  type Paper,
  type PrintPdf,
  type ReportInput,
} from "../src"
import { input, snapshot, summary } from "./fixture"
import { fixtureImages } from "./images"
import { htmlText } from "./read"
import { stateInputs } from "./states"

/*
 * The report as a printed engineering document, read from the HTML every format comes from (the
 * PDF is this HTML printed; apps/server/test/report-export.test.ts prints it and reads the pages
 * back). The first page answers the question, the document block files it, every check is there
 * with its result in words, and the page is the paper's.
 */

const noPdf: PrintPdf = () => Promise.reject(new Error("Only the pdf format prints."))
const htmlOf = async (i: ReportInput, paper: Paper) =>
  new TextDecoder().decode(await exportReport(i, "html", { paper, printPdf: noPdf }))
const squash = (s: string) => s.replace(/\s+/g, " ")
/** Without whitespace: markup puts spaces where the text has none ("Fails :"). */
const bare = (s: string) => s.replace(/\s+/g, "")

const images = fixtureImages(summary, snapshot.material?.yield ?? null, snapshot.studyName)
const sample = input({ images })
const model = reportModel(sample)
const html = await htmlOf(sample, "A4")

/** The first page: everything inside the summary block, which breaks the page after it. */
const firstPage = bare(
  htmlText(/<div class="summary">([\s\S]*?)<\/div>\s*<section id="setup"/.exec(html)?.[1] ?? ""),
)
const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? ""

describe("the first page", () => {
  it("answers the question: the verdict, why it is trusted, the key numbers and one result figure", () => {
    const r = model.results
    if (r === null || r.keyResults === "refused" || model.images.hero === null)
      throw new Error("The sample has results and a von Mises picture.")
    expect(firstPage).toContain(bare(headlineText(r.verdict.headline)))
    expect(firstPage).toContain(bare(verdictDetail(r.verdict)))
    expect(verdictDetail(r.verdict)).toContain("Trusted with caveats: 1 sharp edge left out.")
    for (const k of r.keyResults) expect(firstPage).toContain(bare(`${k.quantity} ${k.line}`))
    expect(firstPage).toContain(bare(figureCaption(model.images.hero)))
    expect(model.images.hero.number).toBe(1)
    // The detail is for the pages after it.
    expect(firstPage).not.toContain(bare(LABELS.setupColumns.join(" ")))
    expect(firstPage).not.toContain(bare(LABELS.checkColumns.join(" ")))
  })

  it("files the report in a document block: part and file hash, study, version, date, who, units", () => {
    const block = squash(
      htmlText(/<table class="doc-block"[\s\S]*?<\/table>/.exec(html)?.[0] ?? ""),
    )
    const fields = Object.fromEntries(model.document.map((f) => [f.label, f.value]))
    expect(fields).toEqual({
      Part: "L-bracket, from l-bracket.step",
      Study: "Bracket static",
      Analysis: "Linear static analysis",
      Units: "mm, N, MPa (N/mm²)",
      Material: "Aluminium 6061-T6",
      "Set up by": "Maya Chen (person), Claude (agent) and Codex (agent)",
      "Report date": model.header.generated,
      Software: `Loadpath ${snapshot.file?.loadpathVersion ?? "?"}`,
      [LABELS.partFile]: snapshot.geometry?.sha256,
      [LABELS.studyFile]: snapshot.file?.studyFileSha256,
    })
    for (const f of model.document) expect(block).toContain(`${f.label} ${f.value}`)
  })

  it("leads with the failed checks when a refused run has no numbers to give", async () => {
    const refused = stateInputs().find(([name]) => name === "not-trusted")?.[1]
    if (refused === undefined) throw new Error("the not-trusted state is missing")
    const out = await htmlOf(refused, "A4")
    const page = /<div class="summary">([\s\S]*?)<section id="setup"/.exec(out)?.[1] ?? ""
    expect(htmlText(page)).toContain("Not trusted: the equilibrium and mesh quality checks failed.")
    expect(page).toContain('<table class="checks"')
    expect(out.match(/<table class="checks"/g)).toHaveLength(1)
  })
})

describe("the body", () => {
  it("has every check, its result in a word as well as a mark", () => {
    const table = /<table class="checks"[\s\S]*?<\/table>/.exec(html)?.[0] ?? ""
    const rows = [...table.matchAll(/<tr class="(pass|warn|fail)">([\s\S]*?)<\/tr>/g)]
    expect(rows).toHaveLength(summary.quality.checks.length)
    for (const c of model.results?.checks ?? []) {
      const row = rows.find((m) => squash(htmlText(m[2] ?? "")).includes(c.label))
      expect(squash(htmlText(row?.[2] ?? "")), c.label).toContain(
        `${STATUS_WORD[c.status]} ${c.label} ${squash(c.text)}`,
      )
    }
  })

  it("numbers the figures in reading order, each with its caption", () => {
    const numbers = [...html.matchAll(/<figcaption><b>Figure (\d+)\.<\/b>/g)].map((m) =>
      Number(m[1]),
    )
    expect(numbers).toEqual(Object.keys(images).map((_, i) => i + 1))
    const order = [...html.matchAll(/<figure class="[^"]*" id="fig-(\d+)">/g)].map((m) =>
      Number(m[1]),
    )
    expect(order).toEqual(numbers)
  })

  it("names the assumptions the numbers rest on, and the tools and numbers in an appendix", () => {
    const text = squash(htmlText(html))
    for (const a of model.results?.assumptions ?? []) expect(text).toContain(a)
    expect(text).toContain("Small displacements")
    expect(html.indexOf(LABELS.assumptions)).toBeLessThan(html.indexOf(LABELS.appendixTools))
    expect(html).toMatch(/<section class="appendix"/)
  })
})

describe("the page", () => {
  it.each(["A4", "Letter"] as const)(
    "is %s, with its margins and size on screen too",
    async (paper) => {
      const out = await htmlOf(sample, paper)
      expect(out).toContain(`size: ${paper === "A4" ? "A4" : "letter"} portrait;`)
      expect(out).toContain(`width: ${PAPER_MM[paper].width}mm;`)
      expect(out).toContain(`data-paper="${paper}"`)
    },
  )

  it("runs a header and a 'Page n of m' footer, and leaves the header off the first page", () => {
    expect(style).toMatch(
      /@bottom-right \{ content: "Page " counter\(page\) " of " counter\(pages\)/,
    )
    expect(style).toMatch(/@top-left \{ content: "Bracket static/)
    expect(style).toMatch(
      /@page :first \{\s*@top-left \{ content: none; \}\s*@top-right \{ content: none; \}/,
    )
  })

  it("never splits a figure, a table or a table row, and keeps headings with what follows", () => {
    expect(style).toMatch(/figure, table, tr, [^{]*\{ break-inside: avoid; \}/)
    expect(style).toMatch(/h1, h2, h3[^{]*\{ break-after: avoid; \}/)
    expect(style).toMatch(/\.summary \{ break-after: page; \}/)
  })

  it("has nothing that only works on a screen", () => {
    expect(html).not.toMatch(
      /<(script|button|input|select|textarea|iframe|video|canvas|nav|details)\b/i,
    )
    expect(html).not.toMatch(/\b(href|src)="(?!data:image\/png;base64,)/)
    expect(style).not.toMatch(/position:\s*(fixed|sticky)|:hover|cursor:|transition/)
  })

  it("cannot be broken out of by a study name, in the running header or anywhere else", async () => {
    const hostile = 'Bracket"; } body { display: none } </style><script>x</script>'
    const out = await htmlOf(input({ images, snapshot: { ...snapshot, studyName: hostile } }), "A4")
    expect(out).not.toContain("<script>")
    expect(out.match(/<\/style>/g)).toHaveLength(1)
    expect(/@top-left \{ content: ("[^"]*");/.exec(out)?.[1]).toMatch(/^"Bracket\\22 /)
  })
})
