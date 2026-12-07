import { existsSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { BRACKET_SETUP, type Harness, connect, example } from "./harness.ts"

/*
 * results.export through MCP: report_export's result formats (viewer, vtu, gif) write the results
 * file and say where it went, what opens it and the verdict; a ".html" path stays a report.
 */

let h: Harness

beforeAll(async () => {
  h = await connect()
  for (const [tool, args] of [
    ["geometry_import", { path: example("l-bracket") }],
    ["study_apply", { commands: BRACKET_SETUP }],
    ["study_run", {}],
  ] as const) {
    const reply = await h.call(tool, args)
    if (reply.isError) throw new Error(`${tool}: ${reply.text}`)
  }
}, 300_000)

afterAll(async () => h.close())

describe("report_export with a results format", () => {
  it("writes the HTML viewer and says what opens it and the verdict", async () => {
    const reply = await h.call("report_export", { format: "viewer" })
    expect(reply.isError, reply.text).toBe(false)
    expect(reply.text).toMatch(
      /^Wrote .*l-bracket-results\.html \(\d+ kB\)\. Opens in any web browser/,
    )
    expect(reply.text).toMatch(/It shows: (PASS|FAIL)/)
    expect(existsSync(join(h.workDir, "l-bracket-results.html"))).toBe(true)
  })

  it("takes the format from a .vtu path", async () => {
    const reply = await h.call("report_export", { path: "bracket.vtu" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("ParaView")
    expect(existsSync(join(h.workDir, "bracket.vtu"))).toBe(true)
  })

  it("animates the plot asked for and counts the frames", async () => {
    const reply = await h.call("report_export", { format: "gif", field: "displacement" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/\d+ kB, 24 frames\)/)
  })

  it("keeps a .html path a report", async () => {
    const reply = await h.call("report_export", { path: "bracket-report.html" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/\(html, \d+ kB/)
  })
})
