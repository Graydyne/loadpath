import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, folderIn } from "./harness.ts"

/*
 * The robot arm link sample in agent replies: its bolt holes, bores, pockets and fillets are said
 * by what they are, each with the handle an agent targets, and a whole bolt circle or pocket is
 * one target. Replies never count holes "from the left" on a part whose holes form a pattern, and
 * never give coordinates for a place that has a name.
 */

let h: Harness
let run = { isError: true, text: "" }

beforeAll(async () => {
  h = await connect({ app: true })
  const opened = await h.call("geometry_import", { sample: "robot-arm-link" })
  if (opened.isError) throw new Error(opened.text)
  await h.call("study_apply", { commands: [{ cmd: "mesh.set", size: "4 mm" }] })
  run = await h.call("study_run")
}, 600_000)
afterAll(() => h.close())

const NTH_FROM = /\b\d+(st|nd|rd|th) (hole |boss )?from the (left|right|front|back|lower|upper)\b/
/** A place said by where it is: "the R20 mm fillet at (178.5, −15.49, 0) mm". */
const PLACE_AT = /\b(fillet|rounded edge|curved face|sloped face|hole|boss|face) at \(/
/** An object spelt into text where its name should be. */
const OBJECT = /\[object /
/** The weakest spot of the sample at a 4 mm mesh, said once, by its most specific feature. */
const WEAKEST =
  "the upper chamfer along the front R20 mm fillet where the beam meets the small boss"

describe("the robot arm link in agent replies", () => {
  it("lists each bolt circle and pocket with its words and handle", async () => {
    const reply = await h.call("geometry_query", {})
    expect(reply.text).toMatch(/bolts1 +pattern +the 8 bolt holes around the large bore/)
    expect(reply.text).toMatch(/pocket\d +pocket +the pocket next to the small boss/)
    expect(reply.text).not.toMatch(NTH_FROM)
  })

  it("targets a whole bolt circle by its handle", async () => {
    const reply = await h.call("geometry_query", { target: "bolts2" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("6 matches")
    const shown = await h.call("selection_set", { target: "bolts1" })
    expect(shown.text).toContain("the 8 bolt holes around the large bore (bolts1)")
  })

  it("says where the part is weakest by the features there", async () => {
    expect(run.isError).toBe(false)
    const summary = await h.call("results_summary")
    const replies = [
      run,
      summary,
      await h.call("results_probe", { at: "weakest" }),
      await h.call("view_focus", { target: "weakest" }),
    ]
    for (const r of replies) {
      expect(r.text).not.toMatch(NTH_FROM)
      expect(r.text).not.toMatch(PLACE_AT)
      expect(r.text).not.toMatch(OBJECT)
    }
    // Agent text adds each feature's handle: "… the small boss (boss2): von Mises".
    expect(summary.text).toMatch(new RegExp(`Weakest at ${WEAKEST}( \\(boss2\\))?: von Mises`))
  })

  it("says the same weakest spot in the verdict and the report", async () => {
    const asJson = await h.call("results_summary", { format: "json" })
    const summary = Schema.decodeSync(
      Schema.fromJsonString(
        Schema.Struct({
          verdict: Schema.Unknown,
          peaks: Schema.Struct({
            governing: Schema.NullOr(Schema.Struct({ region: Schema.String })),
          }),
        }),
      ),
    )(asJson.text)
    expect(summary.peaks.governing?.region).toBe(WEAKEST)
    expect(JSON.stringify(summary.verdict)).not.toMatch(OBJECT)
    const path = join(folderIn(h.workDir, "report"), "report.html")
    expect((await h.call("report_export", { path })).isError).toBe(false)
    const visible = readFileSync(path, "utf8")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
    expect(visible).toContain(WEAKEST)
    expect(visible).not.toMatch(OBJECT)
  })

  it("never spells an object in a face picker, selection or mesh message", async () => {
    const replies = [
      await h.call("geometry_query", {}),
      await h.call("selection_set", { target: "pocket1" }),
      await h.call("view_focus", { target: "bolts2" }),
      await h.call("study_check"),
    ]
    for (const r of replies) expect(r.text).not.toMatch(OBJECT)
  })
})
