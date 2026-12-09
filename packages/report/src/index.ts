import type { ReportFormat } from "@loadpath/contracts"
import { toDocx } from "./docx"
import { html, isPng, raw } from "./html"
import { type ReportInput, ReportInputError } from "./input"
import { type ReportDocument, reportModel } from "./model"
import type { Paper } from "./paper"
import { type PrintPdf, pdfJob } from "./pdf-page"
import {
  appendixNumbers,
  appendixTools,
  assumptions,
  checks,
  documentBlock,
  header,
  heroImage,
  history,
  keyResults,
  mesh,
  meshStudy,
  notes,
  results,
  setup,
  standards,
  verdict,
  warnings,
} from "./sections"
import { type RunningText, styles } from "./styles"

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
export { PRINT_OPTIONS, type PdfJob, type PrintPdf, pdfJob } from "./pdf-page"
export { PAGE_MARGIN_MM } from "./styles"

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

/** What the running header and footer say: the study, the date, and the file it came from. */
const runningText = (m: ReportDocument): RunningText => ({
  title: `${m.header.title} · ${m.header.part}`,
  date: m.header.generated,
  source:
    m.footer === null
      ? "Loadpath"
      : `Loadpath ${m.footer.loadpathVersion} · study file sha256 ${m.footer.studyFileSha256.slice(0, 12)}`,
})

/**
 * The model as one self-contained HTML file laid out on `paper`. Images are inlined; no network
 * URLs. The first page answers the question (verdict, trust and why, key numbers, one result
 * figure); then setup, mesh, results, checks, mesh independence, warnings, notes, assumptions;
 * then the appendix (toolchain and fingerprints, numbers, change history).
 */
export function toHtml(m: ReportDocument, paper: Paper): string {
  const r = m.results
  // A refused run has no numbers: its checks are the answer, so they lead on the first page.
  const checksFirst = r !== null && r.keyResults === "refused"
  const doc = html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        ${m.footer === null ? null : html`<meta name="generator" content="Loadpath ${m.footer.loadpathVersion}" />`}
        <title>${m.header.title}: ${m.header.part} report</title>
        <style>
          ${raw(styles(paper, runningText(m)))}
        </style>
      </head>
      <body>
        <main class="page" data-paper="${paper}">
          <div class="summary">
            ${header(m.header)} ${documentBlock(m.document)}
            ${r === null ? null : [verdict(r), keyResults(r)]} ${heroImage(m.images)}
            ${checksFirst ? checks(r) : null}
          </div>
          ${setup(m)} ${mesh(m)}
          ${r === null ? null : [results(m, r), checksFirst ? null : checks(r), meshStudy(r)]}
          ${standards(m.standards)} ${warnings(m.warnings)} ${notes(m.notes)} ${assumptions(r)}
          ${appendixTools(m, r)} ${r === null ? null : appendixNumbers(r)} ${history(m.history)}
        </main>
      </body>
    </html> `
  return doc.value
}

/**
 * One self-contained HTML report on `paper` (see toHtml for its order). Exports go through
 * exportReport, which always passes the host's paper; A4 here is for tests and samples.
 */
export function buildReport(input: ReportInput, paper: Paper = "A4"): string {
  validate(input)
  return toHtml(reportModel(input), paper)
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
      return new TextEncoder().encode(toHtml(m, options.paper))
    case "pdf":
      return options.printPdf(pdfJob(toHtml(m, options.paper), options.paper))
    case "docx":
      return toDocx(m, options.paper)
  }
}
