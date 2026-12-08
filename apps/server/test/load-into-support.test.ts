import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Problem } from "@loadpath/contracts"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { EXAMPLES, answer, example, newSession, ok } from "./helpers.ts"

/*
 * An agent asked for "500 N down on the hook" set it on face.top. On the wall hook, face.top is
 * the top of the back plate, straight above the two screws: the load ran down the plate into
 * the screw holes, the arm that carries the load in use stayed unloaded, and the run held
 * comfortably. study.check said nothing. It now warns when a load's line of action runs
 * straight into a held hole across its axis.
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

const hook = (load: unknown) => [
  { cmd: "geometry.import", path: example("hook") },
  { cmd: "material.assign", material: "steel-1018" },
  { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole" } } },
  { cmd: "load.add", kind: "force", target: load, value: "500 N", direction: "-Z" },
]

describe("a load that runs straight into a held hole", () => {
  it("is a warning on the hook loaded on top of its back plate", async () => {
    const problems = await problemsOf(hook("face.top"))
    const found = problems.find((p) => p.code === CODE)
    expect(found).toMatchObject({ severity: "warning", items: ["load-1", "support-1"] })
    expect(found?.message).not.toMatch(/\bf\d+\b/)
    expect(found?.message).toContain(
      "Force-1 on the top of the −Y wall points straight at the lower hole",
    )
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

describe("a load set up as intended", () => {
  it("is quiet on the hook loaded on its arm", async () => {
    const problems = await problemsOf(
      hook({ query: { kind: "plane", normal: "+Z", near: [15, 20, 6], count: 1 } }),
    )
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
