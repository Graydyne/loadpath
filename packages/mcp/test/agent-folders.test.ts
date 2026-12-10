import { copyFileSync, existsSync, mkdirSync, symlinkSync } from "node:fs"
import { basename, join } from "node:path"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { connect, example } from "./harness.ts"

/*
 * Folder limits end to end through MCP: an agent whose company limits it to some folders gets a
 * plain refusal it can act on when a tool names a path outside them, whether the path is outside,
 * links outside or climbs out with "..", and the study is left as it was.
 */

/** The L bracket's STEP file copied into `dir`. */
const part = (dir: string) => {
  const file = join(dir, "bracket.step")
  copyFileSync(example("l-bracket"), file)
  return file
}

const setup = async () => {
  const parts = tempDir("loadpath-mcp-parts-")
  const studies = tempDir("loadpath-mcp-studies-")
  const elsewhere = tempDir("loadpath-mcp-elsewhere-")
  const harness = await connect({
    session: { guardedFolders: [], agentFolders: { read: [parts], write: [studies] } },
  })
  whenDone(harness.close)
  return { harness, parts, studies, elsewhere }
}

/** The tool refused the path with words the agent can act on, and the study did not change. */
const refusedPlainly = (
  reply: { readonly text: string; readonly isError: boolean },
  harness: Awaited<ReturnType<typeof setup>>["harness"],
  path: string,
) => {
  expect(reply.isError).toBe(true)
  expect(reply.text).toMatch(/^PathOutsideStudy: Loadpath may only /)
  expect(reply.text).toMatch(/Fix: Choose a path inside .+, or ask the user to allow the folder\./)
  expect(reply.text).not.toContain(path)
  const snap = harness.session.snapshot()
  expect(snap.history).toEqual([])
  expect(snap.canUndo).toBe(false)
}

describe("reading through MCP", () => {
  it("imports a part inside the read folders", async () => {
    const { harness, parts } = await setup()
    const reply = await harness.call("geometry_import", { path: part(parts) })
    expect(reply.isError, reply.text).toBe(false)
  })

  it("refuses a part outside, and gives the full path only in the JSON", async () => {
    const { harness, elsewhere } = await setup()
    const outside = part(elsewhere)
    refusedPlainly(await harness.call("geometry_import", { path: outside }), harness, outside)
    expect(harness.session.snapshot().geometry.status).toBe("none")
    const json = await harness.call("geometry_import", { path: outside, format: "json" })
    expect(json.structured).toMatchObject({
      ok: false,
      error: { code: "PathOutsideStudy", details: { path: outside, access: "read" } },
    })
  })

  it("refuses a link that escapes the read folders", async () => {
    const { harness, parts, elsewhere } = await setup()
    const link = join(parts, "linked.step")
    symlinkSync(part(elsewhere), link)
    const reply = await harness.call("geometry_import", { path: link })
    refusedPlainly(reply, harness, link)
    expect(reply.text).toContain("which links to a place outside")
  })

  it('refuses ".." that climbs out of the read folders', async () => {
    const { harness, parts, elsewhere } = await setup()
    part(elsewhere)
    // Written out, not joined: join would fold the ".." away before the tool saw it.
    const climb = `${parts}/../${basename(elsewhere)}/bracket.step`
    refusedPlainly(await harness.call("geometry_import", { path: climb }), harness, climb)
  })
})

describe("opening a study through MCP", () => {
  it("refuses a study inside the read folders whose part is outside them", async () => {
    const { harness, parts, elsewhere } = await setup()
    // A person keeps the study in the read folder, linked to a part elsewhere.
    const person = await connect()
    whenDone(person.close)
    const file = join(parts, "linked.loadpath.json")
    await person.session.execute(
      { cmd: "geometry.import", path: part(elsewhere) },
      { kind: "human", name: "Maya" },
    )
    await person.session.execute({ cmd: "study.save", path: file }, { kind: "human", name: "Maya" })
    const reply = await harness.call("study_open", { path: file })
    refusedPlainly(reply, harness, join(elsewhere, "bracket.step"))
    expect(reply.text).toMatch(/so it did not open bracket\.step/)
    expect(harness.session.snapshot().geometry.status).toBe("none")
    expect(harness.session.snapshot().file).toBeNull()
  })

  it("opens a study inside the read folders whose part is inside them too", async () => {
    const { harness, parts } = await setup()
    const person = await connect()
    whenDone(person.close)
    const file = join(parts, "inside.loadpath.json")
    await person.session.execute(
      { cmd: "geometry.import", path: part(parts) },
      { kind: "human", name: "Maya" },
    )
    await person.session.execute({ cmd: "study.save", path: file }, { kind: "human", name: "Maya" })
    const reply = await harness.call("study_open", { path: file })
    expect(reply.isError, reply.text).toBe(false)
    expect(harness.session.snapshot().geometry.status).toBe("loaded")
  })
})

describe("writing through MCP", () => {
  it("saves inside the write folders", async () => {
    const { harness, studies } = await setup()
    const file = join(studies, "s.loadpath.json")
    const reply = await harness.call("study_save", { path: file })
    expect(reply.isError, reply.text).toBe(false)
    expect(existsSync(file)).toBe(true)
  })

  it("refuses a file outside, a link out and a climb out, writing nothing", async () => {
    const { harness, studies, elsewhere } = await setup()
    mkdirSync(join(studies, "sub"))
    symlinkSync(elsewhere, join(studies, "out"))
    const paths = [
      join(elsewhere, "a.loadpath.json"),
      join(studies, "out", "b.loadpath.json"),
      `${studies}/sub/../../${basename(elsewhere)}/c.loadpath.json`,
    ]
    for (const path of paths)
      refusedPlainly(await harness.call("study_save", { path }), harness, path)
    for (const name of ["a", "b", "c"])
      expect(existsSync(join(elsewhere, `${name}.loadpath.json`))).toBe(false)
  })
})
