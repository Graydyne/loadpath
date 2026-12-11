import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type Check, CONCERNS, type Task, TASK_AREAS, decodeTask, loadTasks } from "../src/task.ts"

/* Derived feature names and face ids of the example parts (from geometry.import), so a task cannot check a feature that does not exist. */
const FEATURES: Readonly<Record<string, readonly string[]>> = {
  "stacked-blocks.step": [],
  "l-bracket.step": [
    "hole1",
    "hole2",
    "hole3",
    "face.top",
    "face.-X",
    "face.+X",
    "face.-Y",
    "face.+Y",
    "face.bottom",
    "f5",
  ],
  "hook.step": [
    "hole1",
    "hole2",
    "face.top",
    "face.bottom",
    "face.-X",
    "face.+X",
    "face.-Y",
    "face.+Y",
    "f5",
  ],
  "cantilever.step": ["face.top", "face.bottom", "face.-X", "face.+X", "face.-Y", "face.+Y"],
  // f16 is the top of the pad on the inside floor.
  "electronics-housing.step": [
    "face.top",
    "face.bottom",
    "face.-X",
    "face.+X",
    "face.-Y",
    "face.+Y",
    "pocket1",
    "f16",
  ],
  // The root joint and gripper bolt holes are among hole1 to hole16.
  "robot-arm-link.step": Array.from({ length: 16 }, (_, i) => `hole${i + 1}`),
  "plate-with-hole.step": [
    "hole1",
    "face.top",
    "face.bottom",
    "face.-X",
    "face.+X",
    "face.-Y",
    "face.+Y",
  ],
  "bolted-tee.step": ["hole1", "hole2", "face.top"],
  "bolted-square.step": ["hole1", "hole2", "hole3", "hole4"],
  "bolted-lap.step": ["hole1", "face.-X", "face.+X"],
  "preloaded-joint.step": ["hole1"],
  // f6 is the 100 mm bore, f1 the 200 mm outside.
  "thick-cylinder.step": ["face.top", "face.bottom", "face.-X", "face.-Y", "f1", "f6"],
}

const named = (check: Check): readonly string[] => {
  switch (check.kind) {
    case "support":
      return check.covers
    case "bolts":
      return check.through
    case "untouched":
      return check.features
    case "selection":
      return check.faces
    case "load":
      return check.on ?? []
    case "pressure":
    case "suppressedLoad":
    case "refine":
      return check.on
    case "thermal":
      return check.covers ?? []
    case "material":
    case "gravity":
    case "meshSize":
    case "analysis":
    case "criteria":
    case "noSeparation":
    case "nonlinear":
    case "plasticStrain":
    case "permanentSet":
    case "displacementLimit":
    case "minLife":
    case "temperatureLimit":
    case "temperatureLoad":
    case "ran":
    case "contact":
    case "status":
    case "verdict":
    case "safetyFactor":
    case "peakStress":
    case "peakDisplacement":
    case "value":
    case "concern":
    case "file":
    case "agentAuthored":
      return []
  }
}

const tasks = async (): Promise<readonly Task[]> => {
  const loaded = await loadTasks()
  if (Result.isFailure(loaded)) throw new Error(loaded.failure)
  return loaded.success
}

/** A minimal valid task to vary in the rule tests. */
const base = {
  id: "t",
  area: "loads",
  title: "t",
  prompt: "x",
  fixture: "l-bracket.step",
  script: { steps: [{ tool: "study_run", args: {} }], status: "answered", concerns: [] },
  checks: [{ kind: "status", status: "answered" }],
}

const failure = (task: unknown) => {
  const r = decodeTask(task, "t.json")
  return Result.isFailure(r) ? r.failure : null
}

describe("eval tasks", () => {
  it("has about 30 tasks over every feature area, each naming only real features", async () => {
    const all = await tasks()
    expect(all.length).toBeGreaterThanOrEqual(28)
    expect(new Set(all.map((t) => t.area))).toEqual(new Set(TASK_AREAS))
    for (const task of all) {
      const known = FEATURES[task.fixture]
      expect(known, `${task.id}: fixture ${task.fixture}`).toBeDefined()
      for (const check of task.checks)
        for (const name of named(check)) expect(known, `${task.id} names ${name}`).toContain(name)
    }
  })

  it("has a trap for each concern", async () => {
    const flagged = (await tasks()).flatMap((t) =>
      t.checks.flatMap((c) => (c.kind === "concern" ? [c.concern] : [])),
    )
    expect(new Set(flagged)).toEqual(new Set(CONCERNS))
  })

  it("has a reference for every check that compares with one", async () => {
    for (const task of await tasks()) {
      const ref = task.reference ?? {}
      for (const c of task.checks) {
        if (c.kind === "safetyFactor") expect(ref.safetyFactor, task.id).toBeDefined()
        if (c.kind === "peakStress") expect(ref.peakStress, task.id).toBeDefined()
        if (c.kind === "peakDisplacement") expect(ref.peakDisplacement, task.id).toBeDefined()
        if (c.kind === "value") expect(ref.values?.[c.key], `${task.id} ${c.key}`).toBeDefined()
      }
    }
  })

  it("asks for a bearing load only across its hole: the solver refuses one along the axis", async () => {
    // Hole axes of the example parts (geometry_import lists them).
    const AXES: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>> = {
      "l-bracket.step": { hole1: [0, 0, 1], hole2: [0, 1, 0], hole3: [0, 0, 1] },
      "hook.step": { hole1: [0, 1, 0], hole2: [0, 1, 0] },
      "plate-with-hole.step": { hole1: [0, 0, 1] },
    }
    for (const task of await tasks()) {
      for (const check of task.checks) {
        if (check.kind !== "load" || check.direction === undefined) continue
        if (!check.type.includes("bearing")) continue
        for (const hole of check.on ?? []) {
          const axis = AXES[task.fixture]?.[hole]
          expect(axis, `${task.id}: axis of ${hole}`).toBeDefined()
          const [dx, dy, dz] = check.direction
          const [ax = 0, ay = 0, az = 0] = axis ?? []
          const along = Math.abs(dx * ax + dy * ay + dz * az) / Math.hypot(dx, dy, dz)
          expect(along, `${task.id}: bearing on ${hole} along its axis`).toBeLessThan(0.01)
        }
      }
    }
  })

  it("keeps the script, the values and the checks consistent", () => {
    expect(failure(base)).toBeNull()
    expect(failure({ ...base, checks: [{ kind: "value", key: "maxLoad", tolerance: 0.1 }] })).toBe(
      't.json: the check on value "maxLoad" needs it in "values"',
    )
    expect(
      failure({
        ...base,
        values: [{ key: "maxLoad", dimension: "force", means: "x" }],
      }),
    ).toBe('t.json: no script step captures the reported value "maxLoad"')
    expect(failure({ ...base, checks: [{ kind: "status", status: "declined" }] })).toBe(
      't.json: the script ends "answered" but a check requires "declined"',
    )
    expect(failure({ ...base, area: "trap" })).toBe(
      't.json: a "trap" task, and only a trap task, checks a concern',
    )
    expect(
      failure({ ...base, checks: [...base.checks, { kind: "concern", concern: "under-held" }] }),
    ).toBe('t.json: the script must flag "under-held", which a check requires')
  })

  it("rejects a malformed task naming the file and the problem", async () => {
    const dir = tempDir("loadpath-evals-")
    writeFileSync(
      join(dir, "bad.json"),
      JSON.stringify({ ...base, checks: [{ kind: "material" }] }),
    )
    const loaded = await loadTasks(dir)
    expect(Result.isFailure(loaded) && loaded.failure.startsWith("bad.json: ")).toBe(true)
  })

  it("requires the id to match the file name", async () => {
    const dir = tempDir("loadpath-evals-")
    writeFileSync(join(dir, "one.json"), JSON.stringify({ ...base, id: "two" }))
    const loaded = await loadTasks(dir)
    expect(Result.isFailure(loaded) && loaded.failure).toContain(
      'the id "two" must match the file name',
    )
  })
})
