import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { Imported, StudySnapshot } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { answer, EXAMPLES, FACE_ID, example, fail, newSession, ok, problemsIn } from "./helpers.ts"
import { Schema } from "effect"

/*
 * W1-rematch acceptance: geometry.import over an open study re-matches every support, load and
 * named set and answers the report; an edited part keeps its setup; a deleted feature is lost and
 * named; a target that may be on a look-alike waits, and study.run refuses until it is confirmed.
 * The edited parts are examples/rematch/*, made by examples/make_parts.py.
 */

const edited = (name: string) => join(EXAMPLES, "rematch", `${name}.step`)

const SETUP = [
  {
    cmd: "selection.name",
    name: "mounting_holes",
    target: { query: { kind: "hole", normal: "+Z" } },
  },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "mounting_holes[*]" },
  { cmd: "load.add", kind: "bearing", target: "hole2", value: "500 N", direction: "-Z" },
  { cmd: "load.add", kind: "pressure", target: "face.top", value: "1 MPa" },
] as const

const setUp = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, { cmd: "study.apply", commands: SETUP })
  return session
}

type Session = Awaited<ReturnType<typeof setUp>>

const reimport = async (session: Session, path: string): Promise<Imported> =>
  await answer(session, { cmd: "geometry.import", path })

const statuses = (snap: StudySnapshot) => [
  ...snap.selections.map((s) => s.status),
  ...snap.items.map((i) => i.status),
]

describe("geometry.import over an open study", () => {
  it("is an exact match for every target when the same part comes back", async () => {
    const session = await setUp()
    const reply = await reimport(session, edited("l-bracket--same"))
    expect(reply.rematch.ambiguous).toEqual([])
    expect(reply.rematch.lost).toEqual([])
    expect(reply.rematch.matched).toHaveLength(4)
    expect(reply.rematch.matched.every((m) => m.score === 1)).toBe(true)
  })

  it.each([
    "l-bracket--hole-moved",
    "l-bracket--fillet-added",
    "l-bracket--wall-thicker",
    "l-bracket--reordered",
  ])("keeps every support and load after %s", async (name) => {
    const session = await setUp()
    const reply = await reimport(session, edited(name))
    expect(reply.rematch.ambiguous).toEqual([])
    expect(reply.rematch.lost).toEqual([])
    expect(statuses(session.snapshot()).every((s) => s === "ok")).toBe(true)
  })

  it("reports a deleted feature lost, with a fix naming what it was", async () => {
    const session = await setUp()
    const reply = await reimport(session, edited("l-bracket--hole-removed"))
    expect(reply.rematch.lost).toEqual([
      expect.objectContaining({ target: { item: "load-1" }, was: expect.stringContaining("hole") }),
    ])
    const checked = await answer(session, { cmd: "study.check" })
    const problem = checked.problems.find((p) => p.items?.some((id) => id === "load-1"))
    expect(problem).toMatchObject({ severity: "error" })
    expect(problem?.message).toContain(`was on ${reply.rematch.lost[0]?.was}`)
    expect(problem?.message).not.toMatch(FACE_ID)
  })
})

describe("a target that may have moved to a look-alike", () => {
  it("waits: check reports it, run refuses with it, and selection.confirm clears both", async () => {
    const session = await setUp()
    const reply = await reimport(session, edited("l-bracket--hole-moved-far"))
    const waiting = reply.rematch.ambiguous.find((a) => "selection" in a.target)
    expect(waiting?.target).toEqual({ selection: "mounting_holes" })

    const checked = await answer(session, { cmd: "study.check" })
    const problem = checked.problems.find((p) => p.command?.cmd === "selection.confirm")
    expect(problem).toMatchObject({ code: "SelectorUnresolved", severity: "error" })
    expect(problem?.message).not.toMatch(FACE_ID)

    const refused = await fail(session, { cmd: "study.run" })
    expect(refused.code).toBe("CheckFailed")
    const codes = problemsIn(refused)
    expect(codes.some((p) => p.command?.cmd === "selection.confirm")).toBe(true)

    await ok(session, problem?.command)
    const after = await answer(session, { cmd: "study.check" })
    expect(after.problems.filter((p) => p.code === "SelectorUnresolved")).toEqual([])
    expect(statuses(session.snapshot()).every((s) => s === "ok")).toBe(true)
    const last = session.snapshot().history.at(-1)
    expect(last?.change).toMatch(/^Confirmed the named set on /)
    expect(last?.change).not.toMatch(FACE_ID)
  })

  it("shows what waits in the snapshot, for the confirm panel", async () => {
    const session = await setUp()
    await reimport(session, edited("l-bracket--hole-moved-far"))
    const set = session.snapshot().selections.find((s) => s.name === "mounting_holes")
    expect(set?.status).toBe("needs-confirmation")
    expect(set?.review?.was).not.toMatch(FACE_ID)
    expect(set?.review?.candidates[0]?.faces).toEqual(set?.members.flatMap((m) => m.faces))
  })
})

describe("the re-import demo (scripts/demo-tour/9-reimport.json)", () => {
  const Step = Schema.Struct({
    tool: Schema.String,
    args: Schema.Struct({
      path: Schema.optional(Schema.String),
      commands: Schema.optional(Schema.Array(Schema.Unknown)),
    }),
  })
  const tour = Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Struct({ prelude: Schema.Array(Step), steps: Schema.Array(Step) }),
    ),
  )(readFileSync(join(EXAMPLES, "..", "scripts", "demo-tour", "9-reimport.json"), "utf8"))

  it("keeps the setup and confirms one load without naming a face id", async () => {
    const session = newSession()
    const waited: unknown[] = []
    for (const step of [...tour.prelude, ...tour.steps]) {
      if (step.tool === "study_run") continue
      if (step.tool === "geometry_import") {
        const reply = await reimport(session, join(EXAMPLES, "..", step.args.path ?? ""))
        for (const a of reply.rematch.ambiguous) waited.push(a.target)
      } else {
        expect(JSON.stringify(step.args.commands)).not.toMatch(FACE_ID)
        await ok(session, { cmd: "study.apply", commands: step.args.commands })
      }
    }
    expect(waited).toEqual([{ item: "load-1" }])
    const checked = await answer(session, { cmd: "study.check" })
    expect(checked.problems.filter((p) => p.severity === "error")).toEqual([])
    expect(session.snapshot().history.at(-1)?.change).toMatch(/^Confirmed Upright hole load on /)
  })
})
