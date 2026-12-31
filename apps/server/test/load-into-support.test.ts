import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Problem } from "@loadpath/contracts"
import { formatSummary } from "@loadpath/text"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { EXAMPLES, answer, example, newSession, ok } from "./helpers.ts"

/*
 * An agent asked for "500 N down on the hook" set it on face.top. On the wall hook, face.top is
 * the top of the back plate, straight above the two screws: the load ran down the plate into
 * the screw holes, the arm that carries the load in use stayed unloaded, and the run held
 * comfortably. study.check said nothing. It now warns when a load's line of action runs
 * straight into a held hole across its axis, or straight down a held flat face it sits over while
 * a larger face, which could carry it, points the same way. A load on a top face is usually
 * right, so every sample, benchmark and eval setup below must stay quiet.
 */

const CODE = "LoadIntoSupport"
const BENCHMARKS = join(import.meta.dirname, "..", "..", "..", "benchmarks")

/** The part imported, then the setup applied in one step: the problems study.check reports. */
const problemsOf = async ([part, ...setup]: readonly unknown[]): Promise<readonly Problem[]> => {
  const session = newSession()
  await ok(session, part)
  await ok(session, { cmd: "study.apply", commands: setup })
  return (await answer(session, { cmd: "study.check" })).problems
}

const SCREWS = { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } }
const WALL_FIXED = { cmd: "support.add", kind: "fixed", target: "face.-Y" }
const WALL_SLIDING = { cmd: "support.add", kind: "sliding", target: "face.-Y" }

const hook = (load: unknown, supports: readonly unknown[] = [SCREWS]) => [
  { cmd: "geometry.import", path: example("hook") },
  { cmd: "material.assign", material: "steel-1018" },
  ...supports,
  { cmd: "load.add", kind: "force", target: load, value: "500 N", direction: "-Z" },
]
const ARM_TOP = { query: { kind: "plane", normal: "+Z", near: [15, 20, 6], count: 1 } }

/** The ways a person or agent holds the hook to its wall. */
const HELD: readonly (readonly [string, readonly unknown[]])[] = [
  ["its screw holes fixed", [SCREWS]],
  ["its screw holes fixed and its wall face sliding", [SCREWS, WALL_SLIDING]],
  ["its wall face fixed", [WALL_FIXED]],
  ["its screw holes and its wall face fixed", [SCREWS, WALL_FIXED]],
]

describe("a load on top of the hook's back plate", () => {
  it.each(HELD)("is one warning with %s, naming the arm", async (_, supports) => {
    const found = (await problemsOf(hook("face.top", supports))).filter((p) => p.code === CODE)
    expect(found).toHaveLength(1)
    expect(found[0]?.severity).toBe("warning")
    // The message is what the app shows a person; the fix is the agent's.
    expect(found[0]?.message).toContain("Force-1 on the top of the −Y wall")
    expect(found[0]?.message).toMatch(/A larger face points the same way: .+\.$/)
    expect(found[0]?.message).not.toMatch(/\bf\d+\b/)
  })

  it("says which holes the load runs into", async () => {
    const problems = await problemsOf(hook("face.top"))
    const found = problems.find((p) => p.code === CODE)
    expect(found).toMatchObject({ severity: "warning", items: ["load-1", "support-1"] })
    expect(found?.message).not.toMatch(/\bf\d+\b/)
    expect(found?.message).toContain(
      "Force-1 on the top of the −Y wall points straight at the lower hole",
    )
  })
})

describe("a run whose load goes straight into its support", () => {
  it("says so again with the verdict, to a person and an agent, and still gives the verdict", async () => {
    const session = newSession()
    const [part, ...setup] = hook("face.top")
    await ok(session, part)
    await ok(session, {
      cmd: "study.apply",
      commands: [...setup, { cmd: "mesh.set", size: "coarse" }],
    })
    await answer(session, { cmd: "study.run" })
    const summary = await answer(session, { cmd: "results.summary" })
    const warned = session.snapshot().problems.find((p) => p.code === CODE)?.message ?? "none"
    expect(summary.verdict.notes).toContain(warned)
    expect(formatSummary(summary)).toContain(`Note: ${warned}`)
    expect(summary.verdict.outcome).not.toBe("refused")
  }, 300_000)
})

/** The command the "No load yet" fix gives to copy, for a part with nothing set up. */
const exampleLoad = async (part: string) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example(part) })
  const { problems } = await answer(session, { cmd: "study.check" })
  const fix = problems.find((p) => p.code === "NoLoads")?.fix ?? ""
  const command: unknown = JSON.parse(/\{.*\}/.exec(fix)?.[0] ?? "null")
  return { session, fix, command }
}

describe("the example load of a study with none", () => {
  it("is the hook's arm, not the smaller face.top, and works as written", async () => {
    const { session, fix, command } = await exampleLoad("hook")
    expect(fix).not.toContain("face.top")
    await ok(session, SCREWS)
    await ok(session, command)
    const load = session.snapshot().items.find((i) => i.kind === "load")
    expect(load?.faces).toEqual(["f5"])
  })

  it("stays face.top when no larger face points up", async () => {
    expect((await exampleLoad("cantilever")).fix).toContain('"target":"face.top"')
  })
})

/** A benchmark case's script: commands, with the import's path relative to the case. */
const readCase = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      script: Schema.optional(
        Schema.Array(
          Schema.StructWithRest(
            Schema.Struct({ cmd: Schema.String, path: Schema.optional(Schema.String) }),
            [Schema.Record(Schema.String, Schema.Unknown)],
          ),
        ),
      ),
    }),
  ),
)
const readSamples = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      samples: Schema.Array(
        Schema.Struct({ sample: Schema.String, setup: Schema.Array(Schema.Unknown) }),
      ),
    }),
  ),
)
const cases = readdirSync(join(BENCHMARKS, "cases")).flatMap((id): [string, unknown[]][] => {
  const dir = join(BENCHMARKS, "cases", id)
  const parsed = readCase(readFileSync(join(dir, "case.json"), "utf8"))
  const script = parsed.script ?? []
  return script.length === 0
    ? []
    : [
        [
          id,
          script.map((c) =>
            c.cmd === "geometry.import" && c.path !== undefined
              ? { ...c, path: resolve(dir, c.path) }
              : c,
          ),
        ],
      ]
})
const samples = readSamples(
  readFileSync(join(BENCHMARKS, "sample-verdicts.json"), "utf8"),
).samples.filter((s) => s.setup.length > 0)

/** An eval task's scripted answer: its part, then every setup command its steps apply. */
const readTask = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      fixture: Schema.String,
      script: Schema.Struct({
        steps: Schema.Array(
          Schema.Struct({
            tool: Schema.String,
            args: Schema.Struct({
              commands: Schema.optional(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
            }),
          }),
        ),
      }),
    }),
  ),
)
const TASKS = join(import.meta.dirname, "..", "..", "..", "evals", "tasks")
const tasks = readdirSync(TASKS).flatMap((file): [string, unknown[]][] => {
  const task = readTask(readFileSync(join(TASKS, file), "utf8"))
  const setup = task.script.steps.flatMap((s) =>
    s.tool === "study_apply" ? (s.args.commands ?? []) : [],
  )
  return setup.some((c) => c["cmd"] === "load.add")
    ? [[task.id, [{ cmd: "geometry.import", path: join(EXAMPLES, task.fixture) }, ...setup]]]
    : []
})

describe("a load set up as intended", () => {
  it.each(HELD)("is quiet on the hook loaded on its arm with %s", async (_, supports) => {
    const problems = await problemsOf(hook(ARM_TOP, supports))
    expect(problems.filter((p) => p.code === CODE)).toEqual([])
  })

  it.each([
    ["its top, held at its end", "face.-X", "face.top", "-Z"],
    ["its far end, held at its end", "face.-X", "face.+X", "-Z"],
    ["its top, held along its side", "face.-Y", "face.top", "-Z"],
  ])("is quiet on the cantilever loaded on %s", async (_, held, target, direction) => {
    const problems = await problemsOf([
      { cmd: "geometry.import", path: example("cantilever") },
      { cmd: "support.add", kind: "fixed", target: held },
      { cmd: "load.add", kind: "force", target, value: "500 N", direction },
    ])
    expect(problems.filter((p) => p.code === CODE)).toEqual([])
  })

  it.each([
    [
      "pushed sideways at the top of its wall, held by its underside",
      "l-bracket",
      "face.bottom",
      "face.top",
      "+Y",
    ],
    ["pushed on its lip, held by its underside", "hook", "face.bottom", "face.+Y", "-Y"],
    ["pressed on its back plate, held by one side", "hook", "face.+X", "face.top", "-Z"],
  ])("is quiet on a part %s", async (_, part, held, target, direction) => {
    const problems = await problemsOf([
      { cmd: "geometry.import", path: example(part) },
      { cmd: "support.add", kind: "fixed", target: held },
      { cmd: "load.add", kind: "force", target, value: "500 N", direction },
    ])
    expect(problems.filter((p) => p.code === CODE)).toEqual([])
  })

  it.each(tasks)("is quiet on the %s eval task's own answer", async (_, script) => {
    const problems = await problemsOf(script)
    expect(problems.filter((p) => p.code === CODE)).toEqual([])
  })

  it.each(cases)("is quiet on the %s benchmark", async (_, script) => {
    const problems = await problemsOf(script)
    expect(problems.filter((p) => p.code === CODE)).toEqual([])
  })

  it.each(samples.map((s) => [s.sample, s.setup] as const))(
    "is quiet on the %s sample",
    async (sample, setup) => {
      const problems = await problemsOf([
        { cmd: "geometry.import", path: example(sample) },
        ...setup,
      ])
      expect(problems.filter((p) => p.code === CODE)).toEqual([])
    },
  )

  it("is quiet on the robot arm example study", async () => {
    const session = newSession()
    await ok(session, { cmd: "study.open", path: join(EXAMPLES, "robot-arm-link.loadpath.json") })
    const checked = await answer(session, { cmd: "study.check" })
    expect(checked.problems.filter((p) => p.code === CODE)).toEqual([])
  })
})
