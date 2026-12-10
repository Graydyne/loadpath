import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { formatFor } from "../src/formatted.ts"
import { keepingBlocks, reportFromJson } from "../src/report.ts"

/*
 * REPORT.md is made from report.json alone, so the committed page must be exactly what the
 * committed results give: a hand edit, a stale page or a drift failure left out of it shows here.
 */

const ROOT = join(import.meta.dirname, "..")

it("REPORT.md is what report.json gives, drift failures included", async () => {
  const path = join(ROOT, "REPORT.md")
  const committed = readFileSync(path, "utf8")
  const regenerated = keepingBlocks(
    reportFromJson(readFileSync(join(ROOT, "report.json"), "utf8")),
    committed,
  )
  expect(await formatFor(path, regenerated)).toBe(committed)
})
