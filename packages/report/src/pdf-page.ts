import type { Paper } from "./paper"

/*
 * What a PDF printer is asked to do. The PDF is the HTML report printed by headless Chromium
 * (Electron's printToPDF in the desktop app, playwright-core elsewhere), so it carries exactly the
 * HTML's words. The page itself (paper size, margins, the running header and the "Page 2 of 3"
 * footer) is the HTML's own `@page` rule (styles.ts), so the PDF and a browser's own print of the
 * HTML file are the same document; the printer only has to honour it.
 */

export interface PdfJob {
  /** The self-contained report (toHtml) laid out for `paper`, printed with print media. */
  readonly html: string
  /** The paper the HTML's `@page` rule names; printers pass it too, in case CSS is ignored. */
  readonly paper: Paper
}

/** Prints a job to PDF bytes. Rejects when no Chromium can be started or printing fails. */
export type PrintPdf = (job: PdfJob) => Promise<Uint8Array>

/**
 * The options both Chromium printers pass (Electron's printToPDF and Playwright's page.pdf share
 * them): the page as the CSS says, backgrounds on, tagged and outlined for screen readers and
 * the PDF viewer's sidebar. Chromium's own header and footer stay off: the CSS draws them.
 */
export const PRINT_OPTIONS = {
  preferCSSPageSize: true,
  printBackground: true,
  displayHeaderFooter: false,
} as const

export const pdfJob = (html: string, paper: Paper): PdfJob => ({ html, paper })
