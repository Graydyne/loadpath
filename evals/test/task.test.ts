import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { loadTasks } from "../src/task.ts"

/* Derived feature names of the example parts (from geometry.import), so a task cannot check a feature that does not exist. */
const FEATURES: Readonly<Record<string, readonly string[]>> = {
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
  "plate-with-hole.step": [
    "hole1",
    "face.top",
    "face.bottom",
    "face.-X",
    "face.+X",
    "face.-Y",
    "face.+Y",
  ],
}

describe("eval tasks", () => {
  it("loads 6 to 10 tasks covering PRD scenarios 1 to 3, each naming only real features", async () => {
    const loaded = await loadTasks()
    if (Result.isFailure(loaded)) throw new Error(loaded.failure)
    const tasks = loaded.success
    expect(tasks.length).toBeGreaterThanOrEqual(6)
    expect(tasks.length).toBeLessThanOrEqual(10)
    expect(new Set(tasks.map((t) => t.scenario))).toEqual(new Set(["1", "2", "3", "textbook"]))
    for (const task of tasks) {
      const known = FEATURES[task.fixture]
      expect(known, `${task.id}: fixture ${task.fixture}`).toBeDefined()
      for (const check of task.checks) {
        const named =
          "covers" in check
            ? check.covers
            : "features" in check
              ? check.features
              : "on" in check
                ? (check.on ?? [])
                : "faces" in check
                  ? check.faces
                  : []
        for (const name of named) expect(known, `${task.id} names ${name}`).toContain(name)
      }
      expect(
        task.checks.some((c) => c.kind === "ran"),
        `${task.id} checks that it ran`,
      ).toBe(true)
    }
  })

  it("asks for a bearing load only across its hole: the session refuses one along the axis", async () => {
    // Hole axes of the example parts (geometry_import lists them).
    const AXES: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>> = {
      "l-bracket.step": { hole1: [0, 0, 1], hole2: [0, 1, 0], hole3: [0, 0, 1] },
      "hook.step": { hole1: [0, 1, 0], hole2: [0, 1, 0] },
      "plate-with-hole.step": { hole1: [0, 0, 1] },
    }
    const loaded = await loadTasks()
    if (Result.isFailure(loaded)) throw new Error(loaded.failure)
    for (const task of loaded.success) {
      for (const check of task.checks) {
        if (check.kind !== "load" || check.direction === undefined) continue
        const types: readonly string[] = typeof check.type === "string" ? [check.type] : check.type
        if (!types.includes("bearing")) continue
        for (const hole of check.on ?? []) {
          const axis = AXES[task.fixture]?.[hole]
          expect(axis, `${task.id}: axis of ${hole}`).toBeDefined()
          const [dx = 0, dy = 0, dz = 0] = check.direction
          const [ax = 0, ay = 0, az = 0] = axis ?? []
          const along = Math.abs(dx * ax + dy * ay + dz * az) / Math.hypot(dx, dy, dz)
          expect(along, `${task.id}: bearing on ${hole} along its axis`).toBeLessThan(0.01)
        }
      }
    }
  })

  it("rejects a malformed task naming the file and the problem", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-evals-"))
    writeFileSync(
      join(dir, "bad.json"),
      JSON.stringify({
        id: "bad",
        scenario: "1",
        prompt: "x",
        fixture: "l-bracket.step",
        checks: [{ kind: "material" }],
      }),
    )
    const loaded = await loadTasks(dir)
    expect(Result.isFailure(loaded) && loaded.failure.startsWith("bad.json: ")).toBe(true)
  })

  it("requires the id to match the file name", async () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-evals-"))
    writeFileSync(
      join(dir, "one.json"),
      JSON.stringify({
        id: "two",
        scenario: "1",
        prompt: "x",
        fixture: "l-bracket.step",
        checks: [{ kind: "ran" }],
      }),
    )
    const loaded = await loadTasks(dir)
    expect(Result.isFailure(loaded) && loaded.failure).toContain(
      'the id "two" must match the file name',
    )
  })
})
