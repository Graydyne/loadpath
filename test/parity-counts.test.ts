import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// docs/PARITY.md's Counts table tallies the capability rows by status. It was kept by hand, and a
// row added without it (RS-18b) left the tally one short. This recounts the rows.

const doc = readFileSync(join(import.meta.dirname, "..", "docs", "PARITY.md"), "utf8")
const STATUSES = ["has", "partial", "missing"] as const

/** Each capability row's status: the first bold word of a row whose first cell is an id. */
const rowStatuses = (text: string): string[] =>
  text.split("\n").flatMap((line) => {
    if (!/^\|\s*[A-Z]{1,3}-\d+[a-z]?\s*\|/.test(line)) return []
    const status = /\*\*(\w+)\*\*/.exec(line)?.[1]
    return [status ?? `no status: ${line.slice(0, 40)}`]
  })

/** The Counts table: status → rows. */
const tally = (text: string): Record<string, number> => {
  const section = text.split("### Counts")[1] ?? ""
  return Object.fromEntries(
    [...section.matchAll(/^\|\s*(\w+)\s*\|\s*(\d+)\s*\|/gm)].map((m) => [
      (m[1] ?? "").toLowerCase(),
      Number(m[2]),
    ]),
  )
}

describe("docs/PARITY.md counts", () => {
  it("tallies every capability row by its status", () => {
    const rows = rowStatuses(doc)
    const counted = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r === s).length]))
    expect(rows.filter((r) => !(STATUSES as readonly string[]).includes(r))).toEqual([])
    expect(tally(doc)).toEqual({ ...counted, total: rows.length })
  })
})
