import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { BRACKET_SETUP, type Harness, type Reply, connect, example, folderIn } from "./harness.ts"

/*
 * PRD scenario 1 through the MCP tools, as an agent drives it: import, query, one study_apply,
 * run, read, probe, render. Plus all-or-nothing rollback and authorship.
 */

/** results_summary's JSON, for the parts these tests read. */
const readSummary = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      verdict: Schema.Struct({ headline: Schema.String }),
      quality: Schema.Struct({ checks: Schema.Array(Schema.Struct({ id: Schema.String })) }),
    }),
  ),
)

let h: Harness
let imported: Reply
let holes: Reply
let applied: Reply
let run: Reply
const progress: number[] = []

beforeAll(async () => {
  h = await connect()
  imported = await h.call("geometry_import", { path: example("l-bracket") })
  holes = await h.call("geometry_query", { target: { query: { kind: "hole", normal: "+Z" } } })
  applied = await h.call("study_apply", { commands: BRACKET_SETUP })
  run = await h.call("study_run", {}, (p) => progress.push(p))
})
afterAll(() => h.close())

describe("scenario 1 through MCP tools", () => {
  it("import lists the holes with diameter and axis", () => {
    expect(imported.isError).toBe(false)
    expect(imported.text).toContain("hole1 (hole diameter 6.5 mm, axis Z")
    expect(imported.text).toContain("face.top (300 mm²")
  })

  it("query finds exactly the two mount holes by name", () => {
    expect(holes.text).toMatch(/^2 matches/)
    expect(holes.text).toContain("hole1")
    expect(holes.text).toContain("hole3")
    expect(holes.text).not.toContain("hole2")
  })

  it("study_apply reports what each target resolved to and the check", () => {
    expect(applied.isError).toBe(false)
    expect(applied.text).toContain("as test-client (agent)")
    expect(applied.text).toContain("set holes.mount = hole1, hole3")
    expect(applied.text).toContain(
      "support-1: Fixed support on holes.mount[*] (the left hole in the base (hole1) and the right hole in the base (hole3))",
    )
    expect(applied.text).toContain("Check: no problems. Ready to run.")
  })

  it("records the agent, named after the MCP client, as the author", () => {
    const items = h.session.snapshot().items
    expect(items.map((i) => i.createdBy)).toEqual(
      items.map(() => ({ kind: "agent", name: "test-client" })),
    )
  })

  it("study_run leads with the verdict and quality, then the checks and peaks", () => {
    expect(run.isError).toBe(false)
    const [first, ...rest] = run.text.split("\n")
    expect(first).toMatch(/^(PASS|FAIL), quality (green|amber|red)\. /)
    expect(rest[0]).toBe("Quality checks:")
    expect(run.text).toMatch(/equilibrium +Reactions balance/)
    expect(run.text).toMatch(/safety factor +\d/)
    expect(progress.length).toBeGreaterThan(0)
  })

  it("results_summary repeats it; json carries the full summary", async () => {
    const summary = await h.call("results_summary")
    expect(summary.text).toBe(run.text)
    const asJson = await h.call("results_summary", { format: "json" })
    const parsed = readSummary(asJson.text)
    expect(parsed.verdict).toBeDefined()
    expect(parsed.quality.checks.map((c) => c.id)).toEqual([
      "rigidBody",
      "equilibrium",
      "mesh",
      "singularity",
      "convergence",
      "solver",
    ])
  })

  it("says the same verdict headline as the report", async () => {
    const asJson = await h.call("results_summary", { format: "json" })
    const { headline } = readSummary(asJson.text).verdict
    expect(headline).toMatch(/^(Holds|Fails|Yields): /)
    expect(run.text.split("\n")[0]).toContain(headline)
    // Inside the study folder: an agent may not write elsewhere (PathOutsideStudy).
    const path = join(folderIn(h.workDir, "report"), "report.html")
    const exported = await h.call("report_export", { path })
    expect(exported.isError).toBe(false)
    // The report is linked, not inlined: a client opens or reads it on demand.
    expect(exported.links).toEqual([
      { uri: pathToFileURL(path).href, name: "report.html", mimeType: "text/html" },
    ])
    const visible = readFileSync(path, "utf8")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
    expect(visible).toContain(headline)
  })

  it("results_probe starts with the verdict line", async () => {
    const probe = await h.call("results_probe", { at: "hole2" })
    expect(probe.isError).toBe(false)
    expect(probe.text.split("\n")[0]).toBe(run.text.split("\n")[0])
    expect(probe.text).toContain("von Mises min")
  })

  it("results_render returns a PNG image, a caption with the verdict and the texts drawn on it", async () => {
    const render = await h.call("results_render", { field: "vonMises", width: 320, height: 240 })
    expect(render.isError).toBe(false)
    expect(render.images).toHaveLength(1)
    expect(render.images[0]?.mimeType).toBe("image/png")
    expect(
      Buffer.from(render.images[0]?.data ?? "", "base64")
        .subarray(1, 4)
        .toString(),
    ).toBe("PNG")
    const [caption, drawn] = render.text.split("\n")
    expect(caption).toContain("von Mises stress (MPa), iso view")
    expect(drawn).toMatch(/^On the picture: .*Max/)
    expect(render.text).toContain(run.text.split("\n")[0] ?? "")
  })

  it("study_snapshot shows who set up what", async () => {
    const snap = await h.call("study_snapshot")
    expect(snap.text).toContain("Named sets: holes.mount = hole1, hole3 [test-client (agent)].")
    expect(snap.text).toContain("Aluminium 6061-T6 (al-6061-t6)")
    expect(snap.text).toMatch(/support-1 .*\[test-client \(agent\)\]/)
    expect(snap.text).toContain("Criteria: safety factor >= 2, displacement <= 0.5 mm")
  })
})

describe("study_apply is all-or-nothing", () => {
  it("undoes the applied commands and names the failing step, its error and fix", async () => {
    const before = h.session.snapshot()
    const reply = await h.call("study_apply", {
      commands: [
        { cmd: "material.assign", material: "steel-a36" },
        { cmd: "load.add", kind: "force", target: "hole2", value: "100 N", direction: "+X" },
        { cmd: "support.add", kind: "fixed", target: "holes.nope[*]" },
        { cmd: "mesh.set", size: "fine" },
      ],
    })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("study_apply failed at commands[2] (support.add)")
    expect(reply.text).toContain(
      "commands[0..1] were undone, so the study is as it was before this call",
    )
    expect(reply.text).toContain("commands[3] did not run")
    expect(reply.text).toContain('SelectorUnresolved: Nothing is named "holes.nope"')
    expect(reply.text).toContain("\nFix: ")
    const after = h.session.snapshot()
    expect(after.material?.id).toBe("al-6061-t6")
    expect(after.items.map((i) => i.id)).toEqual(before.items.map((i) => i.id))
    expect(after.history.map((e) => e.id)).toEqual(before.history.map((e) => e.id))
  })

  it("dry_run reports and changes nothing", async () => {
    const before = h.session.snapshot().history.length
    const reply = await h.call("study_apply", {
      commands: [{ cmd: "item.remove", id: "support-1" }],
      dry_run: true,
    })
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("NoSupports")
    expect(reply.text).toContain("Dry run: all of it was undone again")
    expect(h.session.snapshot().history.length).toBe(before)
  })
})

describe("switching to a different part", () => {
  it("says the old items match nothing and how to remove them; the refused run lists each problem once", async () => {
    const hook = await h.call("geometry_import", { path: example("hook") })
    expect(hook.text).toContain("probably a different part")
    expect(hook.text).toContain('{"cmd":"item.remove","id":"support-1"}')
    const refused = await h.call("study_run")
    expect(refused.isError).toBe(true)
    expect(refused.text).toMatch(/^CheckFailed: 2 errors to fix before running:\n/)
    expect(refused.text.match(/\(support-1\) lost its faces/g)).toHaveLength(1)
  })
})
