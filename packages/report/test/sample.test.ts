/**
 * Writes a sample report with real headless renders when LOADPATH_REPORT_SAMPLE=<file.html>:
 *   LOADPATH_REPORT_SAMPLE=/tmp/report.html bun run vitest run --project report sample
 */
import { writeFileSync } from "node:fs"
import { describe, it } from "vitest"
import { fixtureImages } from "./images"
import { buildReport } from "../src"
import { input, snapshot, summary } from "./fixture"

const out = process.env.LOADPATH_REPORT_SAMPLE

describe.skipIf(!out)("report sample", () => {
  it("writes a sample report", () => {
    const images = fixtureImages(summary, snapshot.material?.yield ?? null, snapshot.studyName)
    writeFileSync(out ?? "report.html", buildReport(input({ images, summary })))
  })
})
