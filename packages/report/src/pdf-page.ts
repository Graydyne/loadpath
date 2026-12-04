import { escapeHtml } from "./html"
import type { ReportDocument } from "./model"
import type { Paper } from "./paper"

/*
 * What a PDF printer is asked to do. The PDF is the HTML report printed by headless Chromium
 * (Electron's printToPDF in the desktop app, playwright-core elsewhere), so it carries exactly the
 * HTML's words; this module only fixes the page: the paper, its margins and the page-number footer.
 */

/** Page margins in mm. The bottom one leaves room for the page-number footer. */
export const PAGE_MARGIN_MM = { top: 12, right: 13, bottom: 16, left: 13 } as const

export interface PdfJob {
  /** The self-contained report (toHtml), printed with print media. */
  readonly html: string
  readonly paper: Paper
  readonly marginMm: typeof PAGE_MARGIN_MM
  /**
   * Chromium's footer template: the report's name on the left, "Page 2 of 3" on the right. Uses
   * the `pageNumber` and `totalPages` classes Chromium fills in.
   */
  readonly footerTemplate: string
}

/** Prints a job to PDF bytes. Rejects when no Chromium can be started or printing fails. */
export type PrintPdf = (job: PdfJob) => Promise<Uint8Array>

/**
 * Chromium draws the footer in its own tiny document: no page styles reach it, so it says its
 * font, size and colour itself (the default size is too small to read).
 */
const footerTemplate = (m: ReportDocument): string => {
  const name = escapeHtml(`${m.header.title} · ${m.header.part}`)
  const side = `${PAGE_MARGIN_MM.left}mm`
  return (
    `<div style="width:100%;margin:0 ${side};display:flex;justify-content:space-between;` +
    `font:8px system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#5a606a;` +
    `-webkit-print-color-adjust:exact">` +
    `<span>${name}</span>` +
    `<span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`
  )
}

export const pdfJob = (m: ReportDocument, html: string, paper: Paper): PdfJob => ({
  html,
  paper,
  marginMm: PAGE_MARGIN_MM,
  footerTemplate: footerTemplate(m),
})
