import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { ReportResult, SessionEvent } from "@loadpath/contracts"
import {
  LABELS,
  PAPER_MM,
  type Paper,
  type PrintPdf,
  exportReport,
  headlineText,
  pdfJob,
  reportFacts,
  reportModel,
} from "@loadpath/report"
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"
import { beforeAll, describe, expect, it } from "vitest"
import { input, snapshot, summary } from "../../../packages/report/test/fixture"
import { fixtureImages } from "../../../packages/report/test/images"
import { docxParagraphs, docxXml, htmlText, missingFacts } from "../../../packages/report/test/read"
import { stateInputs } from "../../../packages/report/test/states"
import { NoChromium, chromiumPrinter } from "../src/pdf.ts"
import type { Session } from "../src/index.ts"
import { claude, example, fail, maya, newSession, ok, tempDir } from "./helpers.ts"

/*
 * report.export in all three formats. The PDF is printed by a real headless Chromium (Chrome,
 * Edge, or LOADPATH_CHROMIUM) and read back with pdf.js, so the tests check what a reader of the
 * file sees: its words, its pages and its pictures. Without any Chromium the PDF cases skip; the
 * HTML and Word cases always run.
 */

const printer = chromiumPrinter()
const canPrint = await printer(pdfJob(reportModel(input()), "<p>probe</p>", "A4")).then(
  () => true,
  (error: unknown) => {
    if (!(error instanceof NoChromium)) throw error
    return false
  },
)

interface PdfPage {
  readonly text: string
  /** Width and height in points. */
  readonly size: readonly [number, number]
  readonly images: number
}

/** Each page's text (items joined by spaces), size and number of pictures drawn on it. */
async function readPdf(bytes: Uint8Array): Promise<PdfPage[]> {
  const task = getDocument({ data: bytes.slice() })
  const doc = await task.promise
  const pages: PdfPage[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n)
    const content = await page.getTextContent()
    const text = content.items.map((i) => ("str" in i ? i.str : "")).join(" ")
    const ops = await page.getOperatorList()
    const images = ops.fnArray.filter((op) => op === OPS.paintImageXObject).length
    const [, , w = 0, h = 0] = page.view
    pages.push({ text, size: [w, h], images })
  }
  await task.destroy()
  return pages
}

const squash = (s: string) => s.replace(/\s+/g, "")
/** Points (1/72 inch) to millimetres. */
const mm = (pt: number) => (pt / 72) * 25.4
/** A page measures `paper`, to the nearest millimetre. */
const expectPaper = (size: readonly [number, number] | undefined, paper: Paper) => {
  expect(mm(size?.[0] ?? 0)).toBeCloseTo(PAPER_MM[paper].width, 0)
  expect(mm(size?.[1] ?? 0)).toBeCloseTo(PAPER_MM[paper].height, 0)
}
const noPdf: PrintPdf = () => Promise.reject(new Error("Only the pdf format prints."))
/** The pages a text appears on. */
const pagesWith = (pages: readonly PdfPage[], s: string) =>
  pages.flatMap((p, i) => (squash(p.text).includes(squash(s)) ? [i] : []))

const pdf = (over: Parameters<typeof input>[0] = {}, paper: "A4" | "Letter" = "A4") =>
  exportReport(input(over), "pdf", { paper, printPdf: printer })

describe.skipIf(!canPrint)("the PDF report", async () => {
  const images = fixtureImages(summary, snapshot.material?.yield ?? null, snapshot.studyName)
  const pages = canPrint ? await readPdf(await pdf({ images })) : []
  const model = reportModel(input({ images }))
  const all = pages.map((p) => p.text).join(" ")

  it("starts with the verdict, then every quality check", () => {
    expect(pagesWith(pages, summary.verdict.headline)).toEqual([0])
    const text = squash(all)
    const verdict = text.indexOf(squash(summary.verdict.headline))
    for (const c of model.results?.checks ?? []) {
      const at = text.indexOf(squash(`${c.label}`))
      expect(at, c.label).toBeGreaterThan(verdict)
      expect(text).toContain(squash(c.text))
    }
    expect(model.results?.checks).toHaveLength(summary.quality.checks.length)
  })

  it("numbers every page", () => {
    expect(pages.length).toBeGreaterThan(1)
    pages.forEach((p, i) =>
      expect(squash(p.text)).toContain(squash(`Page ${i + 1} of ${pages.length}`)),
    )
  })

  it("never splits a picture across pages", () => {
    // A split picture is drawn once on each page it spans.
    const drawn = pages.reduce((n, p) => n + p.images, 0)
    expect(drawn).toBe(Object.keys(images).length)
  })

  it("never splits a table across pages", () => {
    const r = model.results
    if (r === null || r.reactions === null) throw new Error("The fixture has results.")
    const tables: [string, string[]][] = [
      [
        LABELS.reactionColumns.join(""),
        [...r.reactions.rows.map((x) => x.name), LABELS.appliedLoads],
      ],
      [LABELS.setupColumns.join(""), model.setup.map((x) => x.item)],
      [LABELS.historyColumns.join(""), model.history.rows.map((x) => x.text)],
    ]
    for (const [header, rows] of tables) {
      const at = pagesWith(pages, header)
      // A table that breaks repeats its header on the next page.
      expect(at, header).toHaveLength(1)
      for (const row of rows) expect(pagesWith(pages, row), row).toContain(at[0])
    }
  })

  it("prints on A4 or Letter", async () => {
    expectPaper(pages[0]?.size, "A4")
    expectPaper((await readPdf(await pdf({}, "Letter")))[0]?.size, "Letter")
  })
})

/**
 * The PDF is the HTML printed, so printing can only lose words (clipped or hidden by the page).
 * These states cover every section's longest form; each print starts a browser, so not all.
 */
const PRINTED_STATES = new Set(["pass", "caveats", "not-trusted", "many-fixtures", "long-history"])

describe("the three formats carry the same facts", () => {
  it("prints states that exist (a misspelt one would silently go unprinted)", () => {
    const names = stateInputs().map(([n]) => n)
    for (const n of PRINTED_STATES) expect(names).toContain(n)
  })
  describe.each(stateInputs())("report state %s", async (name, state) => {
    const facts = reportFacts(reportModel(state))
    const html = await exportReport(state, "html", { paper: "A4", printPdf: noPdf })
    const word = await exportReport(state, "docx", { paper: "A4", printPdf: noPdf })
    const texts = {
      html: htmlText(new TextDecoder().decode(html)),
      docx: docxParagraphs(docxXml(word)).join("\n"),
      ...(canPrint && PRINTED_STATES.has(name)
        ? {
            pdf: (
              await readPdf(await exportReport(state, "pdf", { paper: "A4", printPdf: printer }))
            )
              .map((p) => p.text)
              .join("\n"),
          }
        : {}),
    }

    it.each(Object.keys(texts))("in %s", (format) => {
      expect(missingFacts(texts[format as keyof typeof texts] ?? "", facts)).toEqual([])
    })

    it("and the headline comes first in each", () => {
      const r = reportModel(state).results
      if (r === null) return
      const headline = squash(headlineText(r.verdict.headline))
      for (const text of Object.values(texts)) {
        const at = squash(text).indexOf(headline)
        expect(at).toBeGreaterThanOrEqual(0)
        expect(squash(text).indexOf(squash(LABELS.checks))).toBeGreaterThan(at)
      }
    })
  })
})

// ---------------------------------------------------------------------------------------------
// Through the session: the command every client sends.

describe("report.export", () => {
  let session: Session
  let workDir: string

  beforeAll(async () => {
    workDir = tempDir()
    session = newSession({ workDir })
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "hole", normal: "+Z" } },
    })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })
    await ok(session, { cmd: "mesh.set", size: "4 mm" })
    await ok(session, { cmd: "study.run" })
  }, 180_000)

  const exported = async (command: object, author: unknown = maya) =>
    (await ok(session, { cmd: "report.export", ...command }, author)).value as ReportResult

  it("writes Word next to the study, named for the part, when no path is given", async () => {
    const r = await exported({ format: "docx" })
    expect(r.path).toBe(join(workDir, "l-bracket-report.docx"))
    expect(r.format).toBe("docx")
    const bytes = await readFile(r.path)
    expect(r.bytes).toBe(bytes.byteLength)
    expect(bytes.subarray(0, 2).toString()).toBe("PK")
    const verdict = session.snapshot().results?.summary.verdict.headline ?? ""
    expect(docxParagraphs(docxXml(bytes))).toContain(verdict)
    expect(r.images).toEqual(["setup", "vonMises", "displacement", "safetyFactor"])
  })

  it("takes the format from the path's extension", async () => {
    const r = await exported({ path: "named.docx" }, claude)
    expect(r.format).toBe("docx")
    expect((await exported({ path: "plain.html" })).format).toBe("html")
    expect((await exported({ path: "no-extension" })).format).toBe("html")
  })

  it("refuses a path whose extension names another format", async () => {
    const error = await fail(session, { cmd: "report.export", path: "r.html", format: "pdf" })
    expect(error.code).toBe("InvalidCommand")
    expect(error.fix).toContain(".pdf")
  })

  it.skipIf(!canPrint)("prints a PDF with the run's verdict", async () => {
    const r = await exported({ path: "report.pdf" }, claude)
    expect(r.format).toBe("pdf")
    const bytes = new Uint8Array(await readFile(r.path))
    expect(new TextDecoder().decode(bytes.subarray(0, 5))).toBe("%PDF-")
    const text = (await readPdf(bytes)).map((p) => p.text).join(" ")
    const verdict = session.snapshot().results?.summary.verdict.headline ?? ""
    expect(squash(text)).toContain(squash(verdict))
  })

  it("with show: true, opens the report view in a connected app", async () => {
    const events: SessionEvent[] = []
    const stop = session.subscribe((e) => events.push(e))
    // Headless: nothing to show it in, and the reply says so.
    expect((await exported({ format: "html", show: true }, claude)).app).toBe("no-app")
    expect(events.filter((e) => e.type === "report.show")).toEqual([])
    // An app that shows the study connects.
    const app = session.connect()
    app.viewer({ cameraTouched: false })
    const r = await exported({ format: "html", show: true }, claude)
    expect(r.app).toBe("shown")
    expect(events.filter((e) => e.type === "report.show")).toEqual([
      { type: "report.show", author: claude, path: r.path, format: "html" },
    ])
    // Without show, the app is left where it is.
    expect((await exported({ format: "html" }, claude)).app).toBeUndefined()
    expect(events.filter((e) => e.type === "report.show")).toHaveLength(1)
    app.close()
    stop()
  })
})
