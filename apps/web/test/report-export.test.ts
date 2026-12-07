import { REPORT_FORMATS, RESULT_EXPORT_FORMATS } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { FORMAT_CHOICES, RESULT_CHOICES, exportLine, exportReport } from "../src/lib/report-export"

// The app's export menu: every format the server writes is offered, each choice sends the one
// report.export command, and the line beside the menu says where the file went or why not.

describe("the report export menu", () => {
  it("offers exactly the formats report.export writes", () => {
    expect(FORMAT_CHOICES.map((c) => c.format).toSorted()).toEqual([...REPORT_FORMATS].toSorted())
  })

  it("sends report.export with the format and no path, and says where the file went", async () => {
    const sent: unknown[] = []
    const written = { path: "/parts/l-bracket-report.pdf", format: "pdf", bytes: 9, images: [] }
    const state = await exportReport(async (c) => {
      sent.push(c)
      return { ok: true, value: written, events: [] }
    }, "pdf")
    expect(sent).toEqual([{ cmd: "report.export", format: "pdf" }])
    expect(state).toEqual({ phase: "done", written })
    expect(exportLine(state)).toBe("Saved to /parts/l-bracket-report.pdf")
  })

  it("says what went wrong and what to do, in one line", async () => {
    const state = await exportReport(
      async () => ({
        ok: false,
        error: {
          code: "ToolMissing",
          retry: "never",
          message: "No Chromium.",
          fix: "Install Chrome.",
        },
      }),
      "pdf",
    )
    expect(exportLine(state)).toBe("No Chromium. Install Chrome.")
  })

  it("treats a reply it cannot read as a failure, not a success", async () => {
    const state = await exportReport(
      async () => ({ ok: true, value: { nope: 1 }, events: [] }),
      "docx",
    )
    expect(state.phase).toBe("failed")
  })

  it("names the format it is writing while it works", () => {
    expect(exportLine({ phase: "exporting", format: "docx" })).toBe("Writing the Word document")
    expect(exportLine({ phase: "idle" })).toBeNull()
    expect(exportLine({ phase: "choosing" })).toBeNull()
  })

  it("offers exactly the results files results.export writes", () => {
    expect(RESULT_CHOICES.map((c) => c.format).toSorted()).toEqual(
      [...RESULT_EXPORT_FORMATS].toSorted(),
    )
  })

  it("sends results.export for a results file, and says where it went and what opens it", async () => {
    const sent: unknown[] = []
    const written = { path: "/parts/l-bracket-results.vtu", format: "vtu", bytes: 9, note: "Mesh." }
    const state = await exportReport(async (c) => {
      sent.push(c)
      return { ok: true, value: written, events: [] }
    }, "vtu")
    expect(sent).toEqual([{ cmd: "results.export", format: "vtu" }])
    expect(exportLine(state)).toBe(
      "Saved to /parts/l-bracket-results.vtu. Opens in ParaView or any VTK reader.",
    )
  })
})
