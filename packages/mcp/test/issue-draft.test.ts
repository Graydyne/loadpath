import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * WB-report through MCP: report_export with `issue` drafts a GitHub issue for the person to file.
 * The agent gets a link to hand on; nothing is filed or sent.
 */

let h: Harness
beforeAll(async () => {
  h = await connect({ agentName: "Claude" })
})
afterAll(() => h.close())

const bodyOf = (text: string): string => {
  const url = /https:\/\/github\.com\/Graydyne\/loadpath\/issues\/new\?\S+/.exec(text)?.[0] ?? ""
  return new URL(url).searchParams.get("body") ?? ""
}

describe("report_export with issue", () => {
  it("drafts the failing command for the person to file, and says nothing was sent", async () => {
    const failed = await h.call("geometry_import", { path: "no-such-part.step" })
    expect(failed.isError).toBe(true)
    const reply = await h.call("report_export", { issue: { what: "Import fails" } })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/^Drafted an issue for you to file; nothing was sent\./)
    const body = bodyOf(reply.text)
    expect(body).toContain('"cmd":"geometry.import"')
    expect(body).toContain("## Toolchain")
    expect(body).toContain("The part's STEP file is not included.")
  })

  it("lists the STEP file to attach by hand only when asked", async () => {
    await h.call("geometry_import", { path: example("l-bracket") })
    const without = await h.call("report_export", { issue: { what: "Check" } })
    expect(without.text).not.toContain("Attach by hand")
    const asked = await h.call("report_export", { issue: { what: "Check", include: ["step"] } })
    expect(asked.text).toMatch(/Attach by hand: .*l-bracket\.step/)
    expect(bodyOf(asked.text)).toContain("Attach l-bracket.step to this issue")
  })
})
