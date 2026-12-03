import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * CadQuery-style selector strings as an agent sends them: geometry_query and study_apply accept
 * {"query": ">Z[-2]"}, replies say what matched, and a refused construct comes back as an
 * actionable error.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
  await h.call("geometry_import", { path: example("l-bracket") })
})
afterAll(() => h.close())

describe("selector strings through the MCP tools", () => {
  it("geometry_query takes the string as the query shorthand", async () => {
    const reply = await h.call("geometry_query", { query: "%CYLINDER and |Z" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/^2 matches/)
    expect(reply.text).toContain("hole1")
    expect(reply.text).toContain("hole3")
    expect(reply.text).not.toContain("hole2")
  })

  it("study_apply names sets from strings and the history says where they are", async () => {
    const reply = await h.call("study_apply", {
      commands: [
        { cmd: "selection.name", name: "base.top", target: { query: ">Z[-2]" } },
        { cmd: "selection.name", name: "holes.mount", target: { query: "%CYLINDER and |Z" } },
      ],
    })
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("set holes.mount = hole1, hole3")
    const sentences = h.session.snapshot().history.map((e) => e.sentence)
    expect(sentences).toContain(
      'test-client (agent): Named ">Z[-2]" (the top of the base) as "base.top"',
    )
    for (const s of sentences) expect(s).not.toMatch(/\bf\d+\b/)
  })

  it("refuses an unsupported construct with the equivalent to write", async () => {
    const reply = await h.call("geometry_query", { query: "top" })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("Invalid geometry.query command")
    expect(reply.text).toContain('CadQuery named view: there it means ">Y"')
    expect(reply.text).toContain('"face.top"')
  })
})
