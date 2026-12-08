import type { PdfJob, PrintPdf } from "@loadpath/report"
import type { Browser, BrowserType } from "playwright-core"
import { importOptional } from "./optional-module.ts"

/*
 * PDF printing for `loadpath serve`, the CLI and MCP: the HTML report printed by a headless
 * Chromium through playwright-core. playwright-core ships no browser, so this one finds an
 * installed one: LOADPATH_CHROMIUM (an executable path), else Google Chrome, Microsoft Edge, then a
 * Chromium Playwright downloaded. The desktop app prints with Electron's own Chromium instead
 * (apps/desktop/src/pdf.ts), and never loads this module.
 */

/** Thrown when no Chromium could be started; the session reports it as ToolMissing. */
export class NoChromium extends Error {
  constructor(readonly tried: readonly string[]) {
    super(`No Chromium browser could be started (tried ${tried.join(", ")}).`)
    this.name = "NoChromium"
  }
}

/** An installed headless Chromium (see above); NoChromium when none starts. */
export const launchChromium = async (
  chromium: BrowserType,
  executable: string | undefined = process.env["LOADPATH_CHROMIUM"],
): Promise<Browser> => {
  const tried: string[] = []
  const attempts: readonly [string, Parameters<BrowserType["launch"]>[0]][] =
    executable !== undefined
      ? [[`LOADPATH_CHROMIUM=${executable}`, { executablePath: executable }]]
      : [
          ["Google Chrome", { channel: "chrome" }],
          ["Microsoft Edge", { channel: "msedge" }],
          ["Playwright's Chromium", {}],
        ]
  for (const [name, options] of attempts) {
    try {
      return await chromium.launch({ ...options, headless: true })
    } catch {
      tried.push(name)
    }
  }
  throw new NoChromium(tried)
}

const mm = (v: number) => `${v}mm`

/**
 * A printer that starts a browser for each job and closes it after: a report is printed rarely,
 * and nothing is left running between exports. The page has no scripts and no network.
 */
export const chromiumPrinter =
  (executable: string | undefined = process.env["LOADPATH_CHROMIUM"]): PrintPdf =>
  async (job: PdfJob) => {
    // Not shipped with the app's `loadpath` command: MissingModule there, a plain refusal.
    const { chromium } = await importOptional("playwright-core", () => import("playwright-core"))
    const browser = await launchChromium(chromium, executable)
    try {
      const context = await browser.newContext({ javaScriptEnabled: false, offline: true })
      const page = await context.newPage()
      await page.setContent(job.html, { waitUntil: "load" })
      const pdf = await page.pdf({
        format: job.paper,
        margin: {
          top: mm(job.marginMm.top),
          right: mm(job.marginMm.right),
          bottom: mm(job.marginMm.bottom),
          left: mm(job.marginMm.left),
        },
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: "<span></span>",
        footerTemplate: job.footerTemplate,
        tagged: true,
        outline: true,
      })
      return new Uint8Array(pdf)
    } finally {
      await browser.close()
    }
  }
