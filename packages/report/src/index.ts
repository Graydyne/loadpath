import type { ReportFormat } from "@loadpath/contracts"
import { toDocx } from "./docx"
import { html, isPng, raw } from "./html"
import { type ReportInput, ReportInputError } from "./input"
import { type ReportDocument, reportModel } from "./model"
import type { Paper } from "./paper"
import { type PrintPdf, pdfJob } from "./pdf-page"
import {
  footer,
  header,
  heroImage,
  history,
  notes,
  keyResults,
  meshStudy,
  otherImages,
  setup,
  singularities,
  toolchain,
  verdict,
} from "./sections"
import { STYLES } from "./styles"

export {
  KNOWN_IMAGES,
  type ReportHistoryEntry,
  type ReportInput,
  ReportInputError,
  type ReportMaterial,
  type ReportModelInput,
  type ReportSetupItem,
  type StudyReportInput,
} from "./input"
export * from "./model"
export { reportFacts } from "./facts"
export { toDocx } from "./docx"
export { PAPERS, PAPER_MM, PAPER_TWIPS, PRINT_IMAGE_PX, type Paper, paperFor } from "./paper"
export { PAGE_MARGIN_MM, type PdfJob, type PrintPdf, pdfJob } from "./pdf-page"

function validate(input: ReportInput): void {
  for (const [key, bytes] of Object.entries(input.images)) {
    if (!isPng(bytes))
      throw new ReportInputError(
        `Image "${key}" is not a PNG.`,
        "Pass PNG bytes from results.render for every image.",
      )
  }
  if (Number.isNaN(Date.parse(input.generatedAt)))
    throw new ReportInputError(
      `generatedAt "${input.generatedAt}" is not an ISO 8601 timestamp.`,
      "Pass new Date().toISOString().",
    )
}

/** The model as one self-contained HTML file. Images are inlined; no network URLs. */
export function toHtml(m: ReportDocument): string {
  const r = m.results
  const doc = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${m.footer === null ? null : html`<meta name="generator" content="Loadpath ${m.footer.loadpathVersion}" />`}
        <title>${m.header.title}: ${m.header.part} report</title>
        <style>
          ${raw(STYLES)}
        </style>
      </head>
      <body>
        <main class="page">
          ${header(m.header)} ${r === null ? null : [verdict(r), keyResults(r)]}
          ${heroImage(m.images)}
          <div class="break-before"></div>
          ${otherImages(m.images)} ${setup(m.setup)}
          ${r === null ? null : [singularities(r), meshStudy(r), toolchain(r)]} ${notes(m.notes)}
          ${history(m.history)} ${footer(m.footer)}
        </main>
      </body>
    </html> `
  return doc.value
}

/**
 * One self-contained HTML file: verdict and quality first, then key results, images, setup with
 * who set up each item, singularities, history, disclaimer. Prints to one or two A4/Letter pages.
 */
export function buildReport(input: ReportInput): string {
  validate(input)
  return toHtml(reportModel(input))
}

/** What writing a format needs besides the report input. */
export interface ExportOptions {
  readonly paper: Paper
  /** Prints the HTML to PDF with headless Chromium; only the "pdf" format calls it. */
  readonly printPdf: PrintPdf
}

/**
 * The report in one format, as its file's bytes. Every format comes from one model: HTML is
 * written from it, the PDF is that HTML printed, and the Word file is written from its rows.
 */
export async function exportReport(
  input: ReportInput,
  format: ReportFormat,
  options: ExportOptions,
): Promise<Uint8Array> {
  validate(input)
  const m = reportModel(input)
  switch (format) {
    case "html":
      return new TextEncoder().encode(toHtml(m))
    case "pdf":
      return options.printPdf(pdfJob(m, toHtml(m), options.paper))
    case "docx":
      return toDocx(m, options.paper)
  }
}
