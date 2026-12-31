import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { inflateSync } from "node:zlib"
import type { SessionEvent } from "@loadpath/contracts"
import {
  LABELS,
  PAPER_MM,
  type Paper,
  type PrintPdf,
  exportReport,
  headlineText,
  verdictDetail,
  pdfJob,
  reportFacts,
  reportModel,
} from "@loadpath/report"
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"
import { beforeAll, describe, expect, it } from "vitest"
import { input, snapshot, summary } from "../../../packages/report/test/fixture"
import { fixtureImages } from "../../../packages/report/test/images"
import {
  docxParagraphs,
  docxXml,
  htmlText,
  missingFacts,
  selectorSyntax,
} from "../../../packages/report/test/read"
import { stateInputs } from "../../../packages/report/test/states"
import { NoChromium, chromiumPrinter } from "../src/pdf.ts"
import type { Session } from "../src/index.ts"
import { claude, example, fail, maya, newSession, ok, tempDir, valueOf } from "./helpers.ts"

/*
 * report.export in all three formats. The PDF is printed by a real headless Chromium (Chrome,
 * Edge, or LOADPATH_CHROMIUM) and read back with pdf.js, so the tests check what a reader of the
 * file sees: its words, its pages and its pictures. Without any Chromium the PDF cases skip; the
 * HTML and Word cases always run.
 */

const printer = chromiumPrinter()
const canPrint = await printer(pdfJob("<p>probe</p>", "A4")).then(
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

/**
 * The top-left pixel of an 8-bit RGB or RGBA PNG. Every PNG row filter leaves the first pixel of
 * the first row as stored, so no unfiltering is needed.
 */
const cornerPixel = (png: Buffer): readonly number[] => {
  const idat: Buffer[] = []
  let channels = 0
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    const type = png.toString("ascii", at + 4, at + 8)
    const data = png.subarray(at + 8, at + 8 + length)
    if (type === "IHDR") channels = data[9] === 6 ? 4 : 3
    if (type === "IDAT") idat.push(data)
    at += 12 + length
  }
  return [...inflateSync(Buffer.concat(idat)).subarray(1, 4)].slice(0, Math.min(3, channels))
}
/** A page measures `paper`, to the nearest millimetre. */
const expectPaper = (size: readonly [number, number] | undefined, paper: Paper) => {
  expect(mm(size?.[0] ?? 0)).toBeCloseTo(PAPER_MM[paper].width, 0)
  expect(mm(size?.[1] ?? 0)).toBeCloseTo(PAPER_MM[paper].height, 0)
}
const noPdf: PrintPdf = () => Promise.reject(new Error("Only the pdf format prints."))
/** The pages a text appears on. */
const pagesWith = (pages: readonly PdfPage[], s: string) =>
  pages.flatMap((p, i) => (squash(p.text).includes(squash(s)) ? [i] : []))

/** The report's `section` start, and the same with `height` mm of nothing above it. */
const above = (section: string, height: number) =>
  [
    `<section id="${section}">`,
    `<div style="height: ${height}mm"></div><section id="${section}">`,
  ] as const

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

  it("answers the question on the first page: verdict, trust, key numbers, one figure", () => {
    const r = model.results
    if (r === null || r.keyResults === "refused") throw new Error("The fixture has results.")
    const first = squash(pages[0]?.text ?? "")
    expect(first).toContain(squash(verdictDetail(r.verdict)))
    for (const k of r.keyResults) expect(first).toContain(squash(k.line))
    for (const f of model.document) expect(first).toContain(squash(f.value))
    expect(first).toContain(squash("Figure 1."))
    expect(pages[0]?.images).toBe(1)
    expect(first).not.toContain(squash(LABELS.checkColumns.join(" ")))
  })

  it("runs the study's name at the top of every page but the first", () => {
    const running = squash(`${model.header.title} · ${model.header.part}`)
    expect(squash(pages[0]?.text ?? "")).not.toContain(running)
    for (const p of pages.slice(1)) expect(squash(p.text)).toContain(running)
  })

  it("never splits a picture across pages", () => {
    // A split picture is drawn once on each page it spans.
    const drawn = pages.reduce((n, p) => n + p.images, 0)
    expect(drawn).toBe(Object.keys(images).length)
  })

  /*
   * Where a table falls on its page depends on the font (Linux has neither of the Mac's) and on
   * what comes before it, so it is also printed lower down the page. The setup and mesh tables have
   * the same columns: on one page here, on two in a wider font, and neither is split.
   */
  const wider = "body { font-family: Verdana, 'DejaVu Sans'; }</style>"
  it.each([
    ["as laid out here", ["", ""]],
    ["in a wider font", ["</style>", wider]],
    ["with the setup low on its page", above("setup", 170)],
    ["with the mesh low on its page", above("mesh", 90)],
  ] as const)("never splits a table across pages, %s", async (_, [from, to]) => {
    const r = model.results
    if (r === null || r.reactions === null) throw new Error("The fixture has results.")
    const tables: readonly { readonly columns: readonly string[]; readonly rows: string[] }[] = [
      {
        columns: LABELS.reactionColumns,
        rows: [...r.reactions.rows.map((x) => x.name), LABELS.appliedLoads],
      },
      { columns: LABELS.setupColumns, rows: model.setup.map((x) => x.item) },
      { columns: LABELS.setupColumns, rows: model.mesh.map((x) => x.item) },
      { columns: LABELS.historyColumns, rows: model.history.rows.map((x) => x.text) },
    ]
    const styled = (job: Parameters<PrintPdf>[0]) =>
      printer({ ...job, html: job.html.replace(from, to) })
    const printed = await readPdf(
      await exportReport(input({ images }), "pdf", { paper: "A4", printPdf: styled }),
    )
    /** What follows each printing of a table's columns, to the end of its page. */
    const below = (columns: readonly string[]) =>
      printed.flatMap((p) =>
        squash(p.text)
          .split(squash(columns.join("")))
          .slice(1),
      )
    for (const { columns, rows } of tables) {
      const name = columns.join(" ")
      // A table that breaks repeats its columns on the next page.
      expect(below(columns), name).toHaveLength(tables.filter((t) => t.columns === columns).length)
      const whole = below(columns).filter((text) => rows.every((row) => text.includes(squash(row))))
      expect(whole.length, `${name}: ${rows.join(", ")}`).toBeGreaterThan(0)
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

    it.each(Object.entries(texts))("in %s", (_format, text) => {
      expect(missingFacts(text, facts)).toEqual([])
    })

    it.each(Object.entries(texts))("in %s, places in words, never selectors or ids", (_f, text) => {
      expect(selectorSyntax(text)).toEqual([])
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
    valueOf("report.export", await ok(session, { cmd: "report.export", ...command }, author))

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

  it("draws every picture on a light background, as paper is white", async () => {
    const r = await exported({ format: "html" })
    const html = await readFile(r.path, "utf8")
    const pngs = [...html.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map((m) =>
      Buffer.from(m[1] ?? "", "base64"),
    )
    expect(pngs).toHaveLength(r.images.length)
    for (const png of pngs) expect(Math.min(...cornerPixel(png))).toBeGreaterThan(200)
  })

  it("names places in words, never a selector, set name or face id, in every format", async () => {
    const read = {
      html: async (path: string) => htmlText(await readFile(path, "utf8")),
      docx: async (path: string) => docxParagraphs(docxXml(await readFile(path))).join("\n"),
      pdf: async (path: string) =>
        (await readPdf(new Uint8Array(await readFile(path)))).map((p) => p.text).join("\n"),
    }
    const formats = canPrint ? (["html", "docx", "pdf"] as const) : (["html", "docx"] as const)
    for (const format of formats) {
      const text = await read[format]((await exported({ format, path: `plain.${format}` })).path)
      expect(squash(text)).toContain(
        squash("Fixed support on the left hole in the base and the right hole"),
      )
      expect({ format, found: selectorSyntax(text) }).toEqual({ format, found: [] })
    }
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
