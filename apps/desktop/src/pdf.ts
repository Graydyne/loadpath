import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { PdfJob, PrintPdf } from "@loadpath/server"
import { withTempDir } from "@loadpath/temp"
import { BrowserWindow, session } from "electron"

/*
 * PDF reports in the desktop app: the HTML report printed by Electron's own Chromium, so the app
 * needs no other browser. Each job loads the report in a hidden window with no scripts, no
 * network and its own session, prints it, and closes it.
 */

const PARTITION = "loadpath-print"
const INCH_MM = 25.4

/** Only the report file itself and the pictures inlined in it load; nothing reaches a network. */
let guarded = false
const printSession = () => {
  const s = session.fromPartition(PARTITION)
  if (!guarded) {
    s.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !/^(file|data):/.test(details.url) }),
    )
    guarded = true
  }
  return s
}

export const electronPrinter: PrintPdf = (job: PdfJob) =>
  // A file, not a data: URL: the report inlines its pictures and is larger than a URL may be.
  withTempDir("loadpath-print-", async (dir) => {
    const file = join(dir, "report.html")
    const window = new BrowserWindow({
      show: false,
      webPreferences: {
        session: printSession(),
        javascript: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    })
    try {
      await writeFile(file, job.html, "utf8")
      await window.loadFile(file)
      const m = job.marginMm
      const pdf = await window.webContents.printToPDF({
        pageSize: job.paper,
        margins: {
          top: m.top / INCH_MM,
          right: m.right / INCH_MM,
          bottom: m.bottom / INCH_MM,
          left: m.left / INCH_MM,
        },
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: "<span></span>",
        footerTemplate: job.footerTemplate,
        generateTaggedPDF: true,
        generateDocumentOutline: true,
      })
      return new Uint8Array(pdf)
    } finally {
      window.destroy()
    }
  })
