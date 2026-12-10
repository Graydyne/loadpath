import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { type ProblemCode, type StudyChecked } from "@loadpath/contracts"
import { Schema } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { type Session } from "../src/index.ts"
import { EXAMPLES, FACE_ID, claude, example, fail, newSession, ok, valueOf } from "./helpers.ts"

/*
 * WA-intent: a study can mesh, solve and pass every check while modelling the wrong thing (Ma et
 * al., arXiv:2605.09360). study.check takes the request's facts as `expect` and reports each way
 * the setup differs. The trap corpus is the mistakes an agent makes setting up the L-bracket
 * from words; each must be caught with its own problem, and every correct setup, including one
 * built from each eval task, must raise none.
 */

/** The problems study.check adds for `expect`; the rest are the ordinary pre-solve checks. */
const INTENT_CODES: ReadonlySet<ProblemCode> = new Set([
  "LoadMissing",
  "LoadUnexpected",
  "LoadKindMismatch",
  "LoadValueMismatch",
  "LoadDirectionMismatch",
  "LoadPlaceMismatch",
  "SupportMissing",
  "SupportUnexpected",
  "SupportKindMismatch",
  "MaterialMismatch",
  "CriterionMismatch",
])

const check = async (session: Session, expectation?: unknown): Promise<StudyChecked> =>
  valueOf(
    "study.check",
    await ok(
      session,
      expectation === undefined
        ? { cmd: "study.check" }
        : { cmd: "study.check", expect: expectation },
      claude,
    ),
  )

const intentCodes = (checked: StudyChecked): readonly ProblemCode[] =>
  checked.problems.map((p) => p.code).filter((c) => INTENT_CODES.has(c))

/** Start over on the imported bracket and apply `commands` as one change. */
const setUp = async (session: Session, commands: readonly unknown[]) => {
  await ok(session, { cmd: "study.new" }, claude)
  if (commands.length > 0) await ok(session, { cmd: "study.apply", commands }, claude)
}

/*
 * "Check l-bracket.step (aluminium 6061-T6). Its base is bolted down through the two base holes.
 * A bolt through the hole in the upright pulls 1 kN horizontally, away from the base (along +Y).
 * Does it keep a safety factor of 2?" The request in the agent's typed facts, and the setup an
 * agent would build, written differently on purpose: 1 kN vs 1000 N, "+Y" vs [0, 1, 0], the
 * holes by name vs a named set of a query.
 */
const REQUEST = {
  loads: [{ kind: "force", value: "1 kN", direction: "+Y", on: "hole2" }],
  held: [{ on: "hole1" }, { on: "hole3" }],
  material: "al-6061-t6",
  targetSafetyFactor: 2,
} as const

const MATERIAL = { cmd: "material.assign", material: "al-6061-t6" } as const
const MOUNT = {
  cmd: "selection.name",
  name: "mounting_holes",
  target: { query: { kind: "hole", normal: "+Z" } },
} as const
const HELD = { cmd: "support.add", kind: "fixed", target: "mounting_holes[*]" } as const
const PULL = {
  cmd: "load.add",
  kind: "force",
  target: "hole2",
  value: "1000 N",
  direction: [0, 1, 0],
} as const
const TARGET = { cmd: "study.set", targetSafetyFactor: 2 } as const
const CORRECT = [MATERIAL, MOUNT, HELD, PULL, TARGET] as const

/** The correct setup with one command replaced (or, with null, left out). */
const swap = (from: unknown, to: unknown): readonly unknown[] =>
  CORRECT.flatMap((c) => (c === from ? (to === null ? [] : [to]) : [c]))

interface Trap {
  readonly name: string
  readonly setup: readonly unknown[]
  readonly caught: readonly ProblemCode[]
  /** Words the problem's message must hold: what was expected and what the setup has. */
  readonly says: RegExp
  /** The request, when this trap needs one that says more than REQUEST. */
  readonly request?: unknown
  /** "warning" for what is seen but does not block the run; every other mismatch is an error. */
  readonly severity?: "error" | "warning"
}

const TRAPS: readonly Trap[] = [
  {
    name: "load on the wrong hole",
    setup: swap(PULL, { ...PULL, target: "hole1" }),
    caught: ["LoadPlaceMismatch"],
    says: /hole in the (wall|upright)[\s\S]*left hole in the base/,
  },
  {
    name: "sign flipped",
    setup: swap(PULL, { ...PULL, direction: "-Y" }),
    caught: ["LoadDirectionMismatch"],
    says: /\+Y[\s\S]*−Y[\s\S]*opposite/,
  },
  {
    name: "N for kN",
    setup: swap(PULL, { ...PULL, value: "1 N" }),
    caught: ["LoadValueMismatch"],
    says: /1 kN[\s\S]*1 N[\s\S]*1,000×/,
  },
  {
    name: "wrong material",
    setup: swap(MATERIAL, { cmd: "material.assign", material: "steel-a36" }),
    caught: ["MaterialMismatch"],
    says: /Aluminium 6061-T6[\s\S]*A36/,
  },
  {
    name: "held face swapped",
    setup: swap(HELD, { cmd: "support.add", kind: "fixed", target: "face.bottom" }),
    caught: ["SupportMissing", "SupportMissing", "SupportUnexpected"],
    says: /left hole in the base/,
  },
  {
    name: "pressure instead of force",
    setup: swap(PULL, { cmd: "load.add", kind: "pressure", target: "hole2", value: "20 MPa" }),
    caught: ["LoadKindMismatch"],
    says: /force[\s\S]*pressure/,
  },
  {
    name: "missing load",
    setup: swap(PULL, null),
    caught: ["LoadMissing"],
    says: /1 kN/,
  },
  {
    name: "pinned where the request says fixed",
    setup: swap(HELD, { ...HELD, kind: "pinned" }),
    caught: ["SupportKindMismatch", "SupportKindMismatch"],
    says: /fixed[\s\S]*pinned/,
    request: {
      ...REQUEST,
      held: [
        { on: "hole1", kind: "fixed" },
        { on: "hole3", kind: "fixed" },
      ],
    },
  },
  {
    name: "a load the request does not name",
    setup: [
      ...CORRECT,
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    ],
    caught: ["LoadUnexpected"],
    says: /500 N/,
  },
  {
    name: "an over-restraining sliding support the request does not name",
    setup: [...CORRECT, { cmd: "support.add", kind: "sliding", target: "face.bottom" }],
    caught: ["SupportUnexpected"],
    says: /^Not in the request: a sliding support on the underside of the base \(Roller\/Slider-\d+\)\. Fine for a symmetry plane or contact; remove it if it isn't meant to restrain\.$/,
    severity: "warning",
  },
  {
    name: "no safety-factor target",
    setup: swap(TARGET, null),
    caught: ["CriterionMismatch"],
    says: /safety factor[\s\S]*2/,
  },
]

let session: Session
beforeAll(async () => {
  session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") }, claude)
})

describe("study.check expect: the trap corpus", () => {
  it("passes the correct setup with no problem at all", async () => {
    await setUp(session, CORRECT)
    const checked = await check(session, REQUEST)
    expect(checked.problems).toEqual([])
  })

  it.each(TRAPS)("catches $name", async ({ setup, caught, says, request, severity }) => {
    await setUp(session, setup)
    const checked = await check(session, request ?? REQUEST)
    expect(intentCodes(checked).toSorted()).toEqual([...caught].toSorted())
    const problems = checked.problems.filter((p) => INTENT_CODES.has(p.code))
    expect(problems.every((p) => p.severity === (severity ?? "error"))).toBe(true)
    expect(problems.map((p) => p.message).join("\n")).toMatch(says)
    for (const p of problems) expect(p.message).not.toMatch(FACE_ID)
  })

  it("names the command that fixes a single-field mismatch", async () => {
    await setUp(session, swap(PULL, { ...PULL, value: "1 N" }))
    const [problem] = (await check(session, REQUEST)).problems
    const id = problem?.items?.[0]
    expect(problem).toMatchObject({
      code: "LoadValueMismatch",
      items: [expect.stringMatching(/^load-\d+$/)],
      command: { cmd: "item.update", id, patch: { value: "1 kN" } },
    })
  })
})

describe("study.check expect: the same facts written another way", () => {
  it.each([
    [
      "mass for its weight",
      { kind: "force", value: "101.97 kg", direction: [0, 1, 0], on: "hole2" },
    ],
    ["a vector for an axis", { kind: "force", value: "1000 N", direction: [0, 2, 0], on: "hole2" }],
    [
      "the hole by a query",
      {
        kind: "force",
        value: "1 kN",
        direction: "+Y",
        on: { query: { kind: "hole", normal: "+Y" } },
      },
    ],
  ])("accepts %s", async (_name, load) => {
    await setUp(session, CORRECT)
    const checked = await check(session, { ...REQUEST, loads: [load] })
    expect(checked.problems).toEqual([])
  })

  it("matches held regions by faces: the base holes as a query, a set, or each by name", async () => {
    await setUp(
      session,
      swap(HELD, { cmd: "support.add", kind: "fixed", target: { names: ["hole1", "hole3"] } }),
    )
    for (const held of [
      [{ on: { query: { kind: "hole", normal: "+Z" } } }],
      [{ on: "mounting_holes[*]", kind: "fixed" }],
      [{ on: "hole3" }, { on: "hole1" }],
    ]) {
      expect((await check(session, { held })).problems).toEqual([])
    }
  })

  it("sums a force split over several loads on the expected faces", async () => {
    await setUp(session, [
      ...swap(PULL, null),
      { cmd: "load.add", kind: "force", target: "hole2", value: "600 N", direction: "+Y" },
      { cmd: "load.add", kind: "force", target: "hole2", value: "400 N", direction: "+Y" },
    ])
    expect((await check(session, REQUEST)).problems).toEqual([])
  })

  it("refuses an expectation it cannot parse, at the boundary, as the setup commands do", async () => {
    const bad = [
      [
        { loads: [{ kind: "force", value: "1 MPa", on: "hole2" }] },
        "InvalidCommand",
        /is a pressure or stress, but a force/,
      ],
      [{ loads: [{ kind: "force", value: "1000", on: "hole2" }] }, "InvalidCommand", /has no unit/],
      [
        { loads: [{ kind: "force", value: "1 kN", direction: "sideways" }] },
        "InvalidCommand",
        /expect\.loads\[0\]\.direction/,
      ],
      [{ held: [{ on: "hole9" }] }, "SelectorUnresolved", /expect\.held\[0\]\.on/],
      [{}, "InvalidCommand", /expect is empty/],
    ] as const
    for (const [expectation, code, says] of bad) {
      const error = await fail(session, { cmd: "study.check", expect: expectation }, claude)
      expect(error.code, JSON.stringify(expectation)).toBe(code)
      expect(error.message).toMatch(says)
    }
  })
})

describe("study.check intent", () => {
  it("restates the setup in words, each line tied to the history entry that set it", async () => {
    await setUp(session, CORRECT)
    const { intent } = await check(session)
    expect(intent.map((l) => l.topic)).toEqual(["material", "support", "load", "criteria"])
    const text = intent.map((l) => l.sentence).join("\n")
    expect(text).not.toMatch(FACE_ID)
    expect(text).toMatch(/Material: Aluminium 6061-T6, 0\.051 kg, yield/)
    expect(text).toMatch(
      /[Hh]eld fixed at the left hole in the base and the right hole in the base/,
    )
    expect(text).toMatch(/1,000 N force along \+Y/)
    expect(text).toMatch(/safety factor >= 2/)
    const load = intent.find((l) => l.topic === "load")
    expect(load).toMatchObject({ setBy: { cmd: "load.add", author: claude } })
    expect(intent.find((l) => l.topic === "material")?.setBy?.cmd).toBe("material.assign")
  })

  it("names the latest edit as what set a changed item", async () => {
    await setUp(session, CORRECT)
    const id = (await check(session)).intent.find((l) => l.topic === "load")?.item
    await ok(session, { cmd: "item.update", id, patch: { value: "2 kN" } }, claude)
    const { intent } = await check(session)
    const load = intent.find((l) => l.topic === "load")
    expect(load?.sentence).toMatch(/2 kN/)
    expect(load?.setBy?.cmd).toBe("item.update")
  })

  it("says plainly what is missing", async () => {
    await setUp(session, [])
    const { intent } = await check(session)
    expect(intent.map((l) => l.sentence)).toEqual([
      "No material.",
      "Nothing is held.",
      "Nothing is loaded.",
      "No pass or fail criteria: the verdict reports the numbers only.",
    ])
    expect(intent.every((l) => l.setBy === null)).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------
// No false alarms: each eval task's correct setup against the request its checks describe.
//
// The setup is the task's own known-good script where it has one (its study_apply and
// history_undo steps), else built from its checks. The request is always built from the checks,
// in other words than the setup's: kN for N, "+Y" for [0, 1, 0], the features as one names list.
// Trap tasks are left out: their setups are wrong on purpose.

const Vec = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const Features = Schema.NonEmptyArray(Schema.String)
const TaskCheck = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("material"), id: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("support"),
    type: Schema.Literals(["fixed", "sliding", "pinned", "any"]),
    covers: Features,
  }),
  Schema.Struct({
    kind: Schema.Literal("load"),
    newtons: Schema.Finite,
    direction: Schema.optionalKey(Vec),
    on: Schema.optionalKey(Features),
  }),
  Schema.Struct({ kind: Schema.Literal("pressure"), megapascals: Schema.Finite, on: Features }),
  Schema.Struct({ kind: Schema.Literal("gravity"), direction: Vec }),
  Schema.Struct({ kind: Schema.Literal("criteria"), targetSafetyFactor: Schema.Finite }),
  Schema.Struct({ kind: Schema.Literal("displacementLimit"), millimetres: Schema.Finite }),
  // Checks on the run, the files or the answer say nothing about the setup.
  Schema.Struct({ kind: Schema.String }),
])
type TaskCheck = typeof TaskCheck.Type
const Step = Schema.Struct({
  tool: Schema.String,
  args: Schema.Record(Schema.String, Schema.Unknown),
})
const Task = Schema.Struct({
  id: Schema.String,
  fixture: Schema.String,
  area: Schema.optionalKey(Schema.String),
  script: Schema.optionalKey(Schema.Struct({ steps: Schema.Array(Step) })),
  checks: Schema.Array(TaskCheck),
})
type Task = typeof Task.Type

const TASKS_DIR = join(EXAMPLES, "..", "evals", "tasks")
const tasks: readonly Task[] = readdirSync(TASKS_DIR)
  .filter((f) => f.endsWith(".json"))
  .toSorted()
  .map((f) => Schema.decodeUnknownSync(Task)(JSON.parse(readFileSync(join(TASKS_DIR, f), "utf8"))))
  .filter((t) => t.area !== "trap")

const AXES = ["+X", "+Y", "+Z", "-X", "-Y", "-Z"] as const
/** An axis-aligned vector as the axis a person names ("+Y"), so request and setup differ in form. */
const axisWords = (v: readonly number[]): string | readonly number[] => {
  const i = v.findIndex((x) => Math.abs(x) > 0.999)
  return i < 0 ? v : (AXES[i + ((v[i] ?? 0) < 0 ? 3 : 0)] ?? v)
}

/** The request the checks describe, and the setup they describe (for tasks without a script). */
const fromChecks = (checks: readonly TaskCheck[]) => {
  const setup: unknown[] = []
  const request: Record<string, unknown> = {}
  const loads: unknown[] = []
  for (const c of checks) {
    if ("id" in c) {
      setup.push({ cmd: "material.assign", material: c.id })
      request["material"] = c.id
    } else if ("covers" in c) {
      setup.push({
        cmd: "support.add",
        kind: c.type === "any" ? "fixed" : c.type,
        target: { names: c.covers },
      })
      request["held"] = c.covers.map((on) => (c.type === "any" ? { on } : { on, kind: c.type }))
    } else if ("newtons" in c) {
      const direction = c.direction ?? [0, 0, -1]
      const on = c.on ?? ["face.top"]
      setup.push({
        cmd: "load.add",
        kind: "force",
        target: on[0],
        value: `${c.newtons} N`,
        direction,
      })
      loads.push({
        kind: "force",
        value: `${c.newtons / 1000} kN`,
        ...(c.direction === undefined ? {} : { direction: axisWords(c.direction) }),
        ...(c.on === undefined ? {} : { on: { names: c.on } }),
      })
    } else if ("megapascals" in c) {
      setup.push({
        cmd: "load.add",
        kind: "pressure",
        target: c.on[0],
        value: `${c.megapascals} MPa`,
      })
      loads.push({ kind: "pressure", value: `${c.megapascals * 1000} kPa`, on: { names: c.on } })
    } else if (c.kind === "gravity" && "direction" in c) {
      setup.push({ cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: c.direction })
      loads.push({ kind: "gravity", value: "1 g", direction: axisWords(c.direction) })
    } else if ("targetSafetyFactor" in c) {
      setup.push({ cmd: "study.set", targetSafetyFactor: c.targetSafetyFactor })
      request["targetSafetyFactor"] = c.targetSafetyFactor
    } else if ("millimetres" in c) {
      setup.push({ cmd: "study.set", maxDisplacement: `${c.millimetres} mm` })
      request["maxDisplacement"] = `${c.millimetres / 1000} m`
    }
  }
  if (loads.length > 0) request["loads"] = loads
  return { setup, request }
}

/** The setup commands a task's script sends (the tools that change the setup), in order. */
const fromScript = (steps: readonly (typeof Step.Type)[]): readonly unknown[] =>
  steps.flatMap((s): unknown[] =>
    s.tool === "study_apply"
      ? [{ cmd: "study.apply", commands: s.args["commands"] }]
      : s.tool === "history_undo"
        ? [
            {
              cmd: s.args["redo"] === true ? "history.redo" : "history.undo",
              ...s.args,
              redo: undefined,
            },
          ]
        : [],
  )

describe("study.check expect: no false alarms on the eval tasks", () => {
  it("has tasks to read", () => {
    expect(tasks.length).toBeGreaterThan(0)
  })

  it.each(tasks.map((t) => [t.id, t] as const))("%s", async (_id, task) => {
    const s = newSession()
    await ok(s, { cmd: "geometry.import", path: join(EXAMPLES, task.fixture) }, claude)
    const { setup, request } = fromChecks(task.checks)
    const commands: readonly unknown[] =
      task.script === undefined
        ? [{ cmd: "study.apply", commands: setup }]
        : fromScript(task.script.steps)
    for (const command of commands) await ok(s, JSON.parse(JSON.stringify(command)), claude)
    // A task whose checks state no request fact (a custom material and loads that cancel) has
    // nothing for expect to compare.
    if (Object.keys(request).length === 0) return
    const checked = await check(s, request)
    // Warnings (a sliding support for symmetry or contact the checks do not list) are seen but
    // do not block the run; an error would be a false alarm.
    const errors = checked.problems.filter(
      (p) => INTENT_CODES.has(p.code) && p.severity === "error",
    )
    expect(errors).toEqual([])
  })
})
