import { DOMParser } from "@xmldom/xmldom"
import { strFromU8, zlibSync } from "fflate"
import { describe, expect, it } from "vitest"
import {
  PRINT_IMAGE_PX,
  LABELS,
  exportReport,
  headlineText,
  paperFor,
  reportFacts,
  reportModel,
  type PrintPdf,
} from "../src"
import { input, snapshot, summary } from "./fixture"
import { fixtureImages } from "./images"
import { docxParagraphs, docxParts, docxXml, htmlText, missingFacts } from "./read"
import { stateInputs } from "./states"

/*
 * The Word export (and the HTML one it must agree with), from the L-bracket fixture. The PDF is
 * printed by Chromium; apps/server/test/report-export.test.ts prints and reads it back.
 */

const noPdf: PrintPdf = () => Promise.reject(new Error("Only the pdf format prints."))
const docx = (over: Parameters<typeof input>[0] = {}, paper: "A4" | "Letter" = "A4") =>
  exportReport(input(over), "docx", { paper, printPdf: noPdf })

describe("paperFor", () => {
  it("prints on Letter in the Americas that use it, and on A4 elsewhere", () => {
    expect(paperFor("en-US")).toBe("Letter")
    expect(paperFor("en")).toBe("Letter")
    expect(paperFor("es-MX")).toBe("Letter")
    expect(paperFor("fr-CA")).toBe("Letter")
    expect(paperFor("en-GB")).toBe("A4")
    expect(paperFor("de-DE")).toBe("A4")
    expect(paperFor("ja-JP")).toBe("A4")
    expect(paperFor("not a locale!")).toBe("A4")
  })
})

describe("the Word report", async () => {
  const bytes = await docx()
  const xml = docxXml(bytes)
  const paragraphs = docxParagraphs(xml)
  const model = reportModel(input())

  it("is a .docx package Word and LibreOffice can open", () => {
    const parts = docxParts(bytes)
    for (const part of [
      "[Content_Types].xml",
      "_rels/.rels",
      "word/document.xml",
      "word/styles.xml",
      "word/_rels/document.xml.rels",
    ])
      expect(Object.keys(parts), part).toContain(part)
    // Every XML part parses strictly: one malformed part and Word refuses the whole file.
    for (const [name, data] of Object.entries(parts))
      if (/\.(xml|rels)$/.test(name)) expect(() => strictXml(strFromU8(data)), name).not.toThrow()
    // Every relationship the document uses points at a part that is there.
    const rels = docxXml(bytes, "word/_rels/document.xml.rels")
    const targets = new Map(
      [...rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]),
    )
    for (const id of new Set([...xml.matchAll(/r:(?:embed|id)="([^"]+)"/g)].map((m) => m[1]))) {
      const target = targets.get(id ?? "")
      expect(target, id).toBeDefined()
      expect(Object.keys(parts), target).toContain(`word/${target ?? ""}`)
    }
    expect(docxXml(bytes, "[Content_Types].xml")).toMatch(/Extension="png"/)
    // Word will not open a table cell without a paragraph in it.
    for (const tc of xml.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)) expect(tc[0]).toMatch(/<w:p[ >]/)
  })

  it("uses real Word headings, so the navigation pane and a table of contents work", () => {
    const headings = [
      ...xml.matchAll(
        /<w:p>(?:(?!<\/w:p>)[\s\S])*?<w:pStyle w:val="(Heading\d)"\/>[\s\S]*?<\/w:p>/g,
      ),
    ].map((m) => [m[1], docxParagraphs(m[0])[0]])
    // The HTML's order: the answer, then the setup and the results, then the appendix.
    expect(headings).toEqual([
      ["Heading1", snapshot.studyName],
      ["Heading2", LABELS.keyResults],
      ["Heading2", LABELS.setup],
      ["Heading2", LABELS.mesh],
      ["Heading2", LABELS.results],
      ["Heading3", LABELS.reactions],
      ["Heading3", LABELS.singularities],
      ["Heading2", LABELS.checks],
      ["Heading2", LABELS.assumptions],
      ["Heading2", LABELS.appendixTools],
      ["Heading2", LABELS.appendixNumbers],
      ["Heading2", LABELS.history],
    ])
    // The heading styles are defined, so Word lists them in its TOC.
    expect(docxXml(bytes, "word/styles.xml")).toMatch(/w:styleId="Heading1"/)
  })

  it("puts the verdict under the title and document block, before every check and number", () => {
    const verdict = paragraphs.indexOf(summary.verdict.headline)
    expect(verdict).toBeGreaterThan(0)
    expect(verdict).toBeLessThan(paragraphs.indexOf(LABELS.keyResults))
    expect(verdict).toBeLessThan(paragraphs.indexOf(LABELS.checks))
    expect(paragraphs.slice(0, verdict).join(" ")).not.toMatch(/194\.3|0\.181/)
    for (const f of model.document) expect(paragraphs.slice(0, verdict)).toContain(f.value)
  })

  it("writes the document block, checks, key results, reactions, setup and history as tables", () => {
    const tables = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].map((t) => t[0])
    const find = (text: string) => tables.find((t) => docxParagraphs(t).includes(text)) ?? ""
    const r = model.results
    if (r === null || r.reactions === null) throw new Error("The fixture has results.")
    // Short fields two to a row, then each fingerprint on its own.
    const short = model.document.filter((f) => !f.code).length
    expect(rowsOf(find("Report date"))).toBe(Math.ceil(short / 2) + model.document.length - short)
    expect(rowsOf(find("Equilibrium"))).toBe(summary.quality.checks.length + 1)
    expect(rowsOf(find("Maximum von Mises stress"))).toBe(3)
    // Header, one row per fixture, the sum and the applied loads.
    expect(rowsOf(find(LABELS.sumOfReactions))).toBe(r.reactions.rows.length + 3)
    expect(rowsOf(find("Study settings: pass/fail criteria"))).toBe(model.setup.length + 1)
    expect(rowsOf(find("Change"))).toBe(model.history.rows.length + 1)
    // Rows never split, and header rows repeat on a new page.
    for (const t of tables) expect(t).toContain("<w:cantSplit/>")
    expect(find("Study settings: pass/fail criteria")).toContain("<w:tblHeader/>")
  })

  it("leaves the running header off the first page, as the PDF does", () => {
    expect(xml).toContain("<w:titlePg/>")
    const headers = Object.keys(docxParts(bytes)).filter((p) => /^word\/header\d*\.xml$/.test(p))
    const texts = headers.map((p) => docxParagraphs(docxXml(bytes, p)).join(""))
    expect(texts).toContain("")
    expect(texts.some((t) => t.includes(snapshot.studyName))).toBe(true)
  })

  it("numbers its pages in the footer", () => {
    const footer = Object.keys(docxParts(bytes)).find((p) => /^word\/footer\d*\.xml$/.test(p))
    expect(footer).toBeDefined()
    const text = docxXml(bytes, footer)
    expect(text).toContain("PAGE")
    expect(text).toContain("NUMPAGES")
  })

  it("lays out on A4 or Letter", async () => {
    expect(size(xml)).toEqual([11906, 16838])
    expect(size(docxXml(await docx({}, "Letter")))).toEqual([12240, 15840])
  })

  it("embeds each picture at full resolution and draws it at print size", async () => {
    const images = fixtureImages(summary, snapshot.material?.yield ?? null, snapshot.studyName)
    const out = await docx({ images })
    const media = Object.entries(docxParts(out)).filter(([p]) => p.startsWith("word/media/"))
    expect(media).toHaveLength(Object.keys(images).length)
    // The bytes are the renders themselves: nothing was downsampled.
    for (const png of Object.values(images))
      expect(media.some(([, b]) => b.length === png.length)).toBe(true)
    const body = docxXml(out)
    expect(extents(body)).toHaveLength(Object.keys(images).length)
    // Alternative text is the caption.
    expect(body).toContain('descr="von Mises stress, N/mm² (MPa), on the undeformed shape. Peak')
  })

  it("prints the pictures the server renders for print at 300 dots an inch or more", async () => {
    const { width, height } = PRINT_IMAGE_PX
    const big = blankPng(width, height)
    const out = await docx({ images: { vonMises: big, displacement: big, setup: big } })
    const drawn = extents(docxXml(out))
    expect(drawn).toHaveLength(3)
    for (const cx of drawn) expect(width / (cx / EMU_PER_INCH)).toBeGreaterThanOrEqual(300)
  })
})

/** Parse XML, throwing on any error or warning (xmldom only logs them by default). */
const strictXml = (text: string) =>
  new DOMParser({
    errorHandler: (level: string, message: string) => {
      throw new Error(`${level}: ${message}`)
    },
  }).parseFromString(text, "text/xml")

const rowsOf = (table: string) => [...table.matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].length
/** The page size a document's XML sets, in twips. */
const size = (xml: string) => /<w:pgSz w:w="(\d+)" w:h="(\d+)"/.exec(xml)?.slice(1).map(Number)

const EMU_PER_INCH = 914400
/** Drawn widths (EMU) of the pictures in a document's XML. */
const extents = (xml: string) =>
  [...xml.matchAll(/<wp:extent cx="(\d+)" cy="\d+"\/>/g)].map((m) => Number(m[1]))

/** A valid all-black PNG of any size (small: the rows compress to almost nothing). */
function blankPng(width: number, height: number): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: Uint8Array) => {
    let c = 0xffffffff
    for (const x of b) c = (crcTable[(c ^ x) & 0xff] ?? 0) ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length)
    const view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    out.set(new TextEncoder().encode(type), 4)
    out.set(data, 8)
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)))
    return out
  }
  const ihdr = new Uint8Array(13)
  const v = new DataView(ihdr.buffer)
  v.setUint32(0, width)
  v.setUint32(4, height)
  ihdr.set([8, 2, 0, 0, 0], 8) // 8-bit RGB
  const raw = new Uint8Array(height * (1 + width * 3)) // filter byte 0, black pixels
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlibSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ]
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    png.set(p, at)
    at += p.length
  }
  return png
}

describe.each(stateInputs())("report state %s carries every fact", async (_name, state) => {
  const model = reportModel(state)
  const facts = reportFacts(model)
  const html = new TextDecoder().decode(
    await exportReport(state, "html", { paper: "A4", printPdf: noPdf }),
  )
  const word = await exportReport(state, "docx", { paper: "A4", printPdf: noPdf })

  it("has facts to compare", () => {
    expect(facts.length).toBeGreaterThan(20)
    if (model.results !== null)
      expect(facts).toContain(headlineText(model.results.verdict.headline))
  })

  it("in the HTML", () => {
    expect(missingFacts(htmlText(html), facts)).toEqual([])
  })

  it("in the Word document", () => {
    expect(missingFacts(docxParagraphs(docxXml(word)).join("\n"), facts)).toEqual([])
  })
})
