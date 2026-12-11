import { copyFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Problem, ProblemCode } from "@loadpath/contracts"
import { createSession, resolveTools } from "@loadpath/server"
import { withTempDir } from "@loadpath/temp"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type SupportedCase, loadCases } from "../src/cases.ts"
import { BENCH_AUTHOR } from "../src/run.ts"
import { loadSamplePins } from "../src/samples.ts"

/*
 * Spec 51 §3.4: every band is set so that no real input in the repository trips it. Each
 * benchmark case's script, each shipped sample with its pinned setup and each part and study in
 * examples/ is set up through the product and checked: none raises an implausible material, part
 * size or load magnitude.
 *
 * One exception, chosen by decision S3: the part size band ends at 20 m, so the 32 m beam of
 * long-beam-self-weight is flagged (a warning, which does not block its run).
 *
 * The MacNeal–Harder thick cylinders are nearly incompressible on purpose (ν = 0.49 and 0.4999,
 * the point of the test), so the nearly-incompressible material warning is right for them.
 */

const SANITY: readonly ProblemCode[] = [
  "SuspiciousMaterial",
  "SuspiciousPartSize",
  "SuspiciousMagnitude",
]
const EXPECTED: Readonly<Record<string, readonly ProblemCode[]>> = {
  "long-beam-self-weight": ["SuspiciousPartSize"],
  "mh-thick-cylinder-49": ["SuspiciousMaterial"],
  "mh-thick-cylinder-4999": ["SuspiciousMaterial"],
}

const EXAMPLES = resolve(import.meta.dirname, "..", "..", "examples")
const TOOLS = resolveTools()

/** The sanity problems study.check raises after `commands`, run in a fresh session in `dir`. */
const raised = (dir: string, commands: readonly unknown[]) =>
  withTempDir("loadpath-false-alarms-", async (scratch) => {
    const session = createSession({ workDir: dir, scratchDir: scratch, tools: TOOLS })
    for (const c of commands) {
      const done = await session.execute(c, BENCH_AUTHOR)
      if (!done.ok) throw new Error(`${JSON.stringify(c)}: ${done.error.message}`)
    }
    const checked = await session.execute({ cmd: "study.check" }, BENCH_AUTHOR)
    if (!checked.ok) throw new Error(checked.error.message)
    const { problems } = checked.value as { problems: readonly Problem[] }
    return problems.filter((p) => SANITY.includes(p.code))
  })

const cases = loadCases()
if (Result.isFailure(cases)) throw new Error(cases.failure)
const supported = cases.success.filter((c): c is SupportedCase => c.status === "supported")

const pins = loadSamplePins()
if (Result.isFailure(pins)) throw new Error(pins.failure)

describe("no false alarms on the repository's own inputs (spec 51)", () => {
  it.each(supported.map((c) => [c.id, c] as const))("benchmark case %s", async (id, c) => {
    const problems = await raised(
      c.dir,
      c.script.map((s) => s.json),
    )
    expect(problems.map((p) => p.code)).toEqual(EXPECTED[id] ?? [])
    expect(problems.every((p) => p.severity === "warning")).toBe(true)
  })

  it.each(pins.success.samples.map((p) => [p.sample, p] as const))(
    "sample %s",
    async (sample, pin) => {
      const problems = await withTempDir("loadpath-false-alarms-sample-", (dir) =>
        raised(dir, [{ cmd: "study.sample", name: sample }, ...pin.setup]),
      )
      expect(problems).toEqual([])
    },
  )

  const parts = readdirSync(EXAMPLES).filter((f) => f.endsWith(".step"))
  it.each(parts)("example part %s", async (part) => {
    expect(
      await raised(EXAMPLES, [{ cmd: "geometry.import", path: join(EXAMPLES, part) }]),
    ).toEqual([])
  })

  const studies = readdirSync(EXAMPLES).filter((f) => f.endsWith(".loadpath.json"))
  it.each(studies)("example study %s", async (study) => {
    // Opened from a copy beside its part, so nothing is written next to the examples.
    const problems = await withTempDir("loadpath-false-alarms-study-", (dir) => {
      copyFileSync(join(EXAMPLES, study), join(dir, study))
      for (const f of readdirSync(EXAMPLES).filter((x) => x.endsWith(".step")))
        copyFileSync(join(EXAMPLES, f), join(dir, f))
      return raised(dir, [{ cmd: "study.open", path: join(dir, study) }])
    })
    expect(problems).toEqual([])
  })
})
