import { readFileSync } from "node:fs"
import { join } from "node:path"
import { isRecord, parseForceOrMass } from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { EXAMPLES_DIR, type Task } from "../src/task.ts"

/*
 * Which tasks solve the setup of a shipped sample whose verdict is pinned
 * (benchmarks/sample-verdicts.json), read from the commands alone, so a task's key can be held to
 * the pin without solving anything. A linear static study's stress grows with its load, so a task
 * that differs from the sample only in how hard it pushes is held to the pin scaled by the loads.
 */

const PINS = join(import.meta.dirname, "..", "..", "benchmarks", "sample-verdicts.json")

const PinsSchema = Schema.Struct({
  tolerance: Schema.Struct({ relative: Schema.Finite }),
  samples: Schema.Array(
    Schema.Struct({
      sample: Schema.String,
      setup: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
      safetyFactor: Schema.Finite,
    }),
  ),
})

const StudyFileSchema = Schema.Struct({
  material: Schema.Record(Schema.String, Schema.Unknown),
  items: Schema.Array(Schema.Struct({ command: Schema.Record(Schema.String, Schema.Unknown) })),
})

type Command = Readonly<Record<string, unknown>>

/** What decides a linear result: everything but names, criteria and the size of the one load. */
interface Setup {
  readonly key: string
  readonly newtons: number
}

/** The commands' setup; null when it is not one sized load, or a command here is not understood. */
const setupOf = (part: string, commands: readonly Command[]): Setup | null => {
  const named = new Map<string, unknown>()
  let material: unknown = null
  const items: unknown[] = []
  const newtons: number[] = []
  for (const { name, ...c } of commands) {
    const target =
      typeof c["target"] === "string"
        ? (named.get(c["target"].replace(/\[\*\]$/, "")) ?? c["target"])
        : c["target"]
    switch (c["cmd"]) {
      case "selection.name":
        named.set(String(name), target)
        break
      case "material.assign":
        material = c
        break
      case "support.add":
        items.push({ ...c, target })
        break
      case "load.add": {
        const { value, ...rest } = c
        const force = typeof value === "string" ? parseForceOrMass(value) : null
        if (force === null || Result.isFailure(force)) return null
        newtons.push(force.success.value)
        items.push({ ...rest, target })
        break
      }
      case "study.set":
        if (c["analysis"] !== undefined) return null
        break
      default:
        return null
    }
  }
  const [only] = newtons
  return only === undefined || newtons.length > 1
    ? null
    : { key: JSON.stringify([part, material, items]), newtons: only }
}

/** The setup a task's script leaves: its study_apply calls, less those it undid. */
const taskSetup = (task: Task): Setup | null => {
  const applied: Command[][] = []
  for (const step of task.script.steps) {
    const commands = step.args["commands"]
    if (step.tool === "study_apply" && Array.isArray(commands))
      applied.push(commands.filter(isRecord))
    else if (step.tool === "history_undo") applied.pop()
    else if (step.tool === "study_sweep") return null
  }
  return setupOf(task.fixture, applied.flat())
}

const pins = Schema.decodeUnknownSync(PinsSchema)(JSON.parse(readFileSync(PINS, "utf8")))

/** How far a key may sit from its pin: the pins' own tolerance. */
export const PIN_TOLERANCE = pins.tolerance.relative

const samples = pins.samples.map((pin) => {
  const part = `${pin.sample}.step`
  // A sample that needs no setup commands ships them in its study file.
  const shipped = (): readonly Command[] => {
    const file = Schema.decodeUnknownSync(StudyFileSchema)(
      JSON.parse(readFileSync(join(EXAMPLES_DIR, `${pin.sample}.loadpath.json`), "utf8")),
    )
    return [file.material, ...file.items.map((i) => i.command)]
  }
  const setup = setupOf(part, pin.setup.length > 0 ? pin.setup : shipped())
  if (setup === null) throw new Error(`the ${pin.sample} sample's setup is not one sized load`)
  return { ...pin, ...setup }
})

/** The safety factor the pinned sample gives for this task's setup; null when none has it. */
export const pinnedSafetyFactor = (task: Task): number | null => {
  const setup = taskSetup(task)
  const pin = samples.find((s) => s.key === setup?.key)
  return setup === null || pin === undefined
    ? null
    : (pin.safetyFactor * pin.newtons) / setup.newtons
}

/** The safety factor a task's key stands for: its own, or its largest load at the target factor. */
export const keySafetyFactor = (task: Task): number | null => {
  const reference = task.reference ?? {}
  if (reference.safetyFactor !== undefined) return reference.safetyFactor
  const capture = task.script.steps
    .flatMap((s) => (s.capture === undefined ? [] : [s.capture]))
    .find((c) => "summary" in c && c.summary === "loadAtTarget")
  const load = capture === undefined ? undefined : reference.values?.[capture.key]
  const target = task.checks.find((c) => c.kind === "criteria")?.targetSafetyFactor ?? 2
  const setup = taskSetup(task)
  return load === undefined || setup === null ? null : (load * target) / setup.newtons
}
