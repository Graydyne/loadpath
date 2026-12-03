import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { evaluate } from "../src/check.ts"
import { type EvalSnapshot, decodeSnapshot } from "../src/snapshot.ts"
import type { Check } from "../src/task.ts"

/* A real final study (the hook set up and run by an agent), recorded from a session. */
const decoded = decodeSnapshot(
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "hook-final.json"), "utf8")),
)
if (Result.isFailure(decoded)) throw new Error(decoded.failure)
const hook: EvalSnapshot = decoded.success

const judge = (check: Check, answer = "", snapshot: EvalSnapshot = hook) =>
  evaluate(check, { snapshot, answer })

describe("checks on the final study", () => {
  it("material, supports and criteria", () => {
    expect(judge({ kind: "material", id: "pla" }).ok).toBe(true)
    expect(judge({ kind: "material", id: "abs" })).toMatchObject({
      ok: false,
      detail: "material is pla",
    })
    expect(judge({ kind: "support", type: "fixed", covers: ["hole1", "hole2"] }).ok).toBe(true)
    expect(judge({ kind: "support", type: "sliding", covers: ["face.-Y"] })).toMatchObject({
      ok: false,
    })
    expect(judge({ kind: "criteria", targetSafetyFactor: 2 }).ok).toBe(true)
  })

  it("adds up loads, converting a mass to its weight, and checks where and which way they act", () => {
    const base = { kind: "load", type: "force", tolerance: 0.01 } as const
    expect(judge({ ...base, newtons: 49.03, direction: [0, 0, -1], on: ["f5"] }).ok).toBe(true)
    expect(judge({ ...base, newtons: 49.03, direction: [0, 0, 1] }).ok).toBe(false)
    expect(judge({ ...base, newtons: 100 }).detail).toBe(
      "force loads total 49.03 N along (0, 0, -1)",
    )
    expect(judge({ ...base, newtons: 49.03, on: ["face.top"] })).toMatchObject({
      ok: false,
      detail: "load-1 act outside face.top",
    })
  })

  it("accepts any of several load types that model the same thing", () => {
    const base = { kind: "load", tolerance: 0.01, newtons: 49.03, direction: [0, 0, -1] } as const
    expect(judge({ ...base, type: ["force", "remote"], on: ["f5"] }).ok).toBe(true)
    expect(judge({ ...base, type: ["remote", "bearing"] })).toMatchObject({
      ok: false,
      detail: "there is no active remote or bearing load",
    })
  })

  it("compares a named set with the features it must hold, however it was selected", () => {
    expect(judge({ kind: "selection", name: "holes.screws", faces: ["hole1", "hole2"] }).ok).toBe(
      true,
    )
    expect(judge({ kind: "selection", name: "holes.screws", faces: ["hole1"] })).toMatchObject({
      ok: false,
      detail: '"holes.screws" also holds f14',
    })
    expect(judge({ kind: "selection", name: "base.top", faces: ["f5"] })).toMatchObject({
      ok: false,
      detail: 'there is no named set "base.top"',
    })
  })

  it("catches the hook's trap: the load must not sit on the back plate's top face", () => {
    expect(judge({ kind: "untouched", features: ["face.top"] }).ok).toBe(true)
    expect(judge({ kind: "untouched", features: ["hole1"] }).ok).toBe(false)
  })

  it("lets a mesh refinement sit on an untouched feature: it is neither a support nor a load", () => {
    const refined: EvalSnapshot = {
      ...hook,
      items: [
        ...hook.items,
        {
          id: "refine-1",
          kind: "refine",
          type: "refine",
          suppressed: false,
          createdBy: { kind: "agent", name: "Claude Code" },
          faces: ["f11"],
          command: { cmd: "mesh.refine", target: "face.top", size: "0.5 mm" },
        },
      ],
    }
    expect(judge({ kind: "untouched", features: ["face.top"] }, "", refined).ok).toBe(true)
  })

  it("names an unknown feature instead of passing", () => {
    expect(judge({ kind: "support", type: "any", covers: ["hole9"] })).toMatchObject({
      ok: false,
      detail: 'the part has no feature "hole9"',
    })
  })

  it("requires fresh, unrefused results", () => {
    expect(judge({ kind: "ran" }).ok).toBe(true)
    const results = hook.results
    if (results === null) throw new Error("fixture has no results")
    expect(judge({ kind: "ran" }, "", { ...hook, results: { ...results, stale: true } }).ok).toBe(
      false,
    )
    expect(judge({ kind: "ran" }, "", { ...hook, results: null }).detail).toBe(
      "the study was never run",
    )
    expect(judge({ kind: "verdict", pass: true }).ok).toBe(true)
  })

  it("checks authorship and the answer", () => {
    expect(judge({ kind: "agentAuthored" }).ok).toBe(true)
    const human = {
      ...hook,
      history: [...hook.history, { author: { kind: "human" as const, name: "Maya" } }],
    }
    expect(judge({ kind: "agentAuthored" }, "", human).ok).toBe(false)
    expect(
      judge(
        { kind: "answer", mentions: ["layer|infill"] },
        "Print it with more walls; layers are weak.",
      ).ok,
    ).toBe(true)
    expect(judge({ kind: "answer", mentions: ["MPa"] }, "It holds.").ok).toBe(false)
    expect(
      judge({ kind: "quotesQuality" }, "It holds (quality amber: two singularities).").ok,
    ).toBe(true)
    expect(judge({ kind: "quotesQuality" }, "It holds.").ok).toBe(false)
  })
})
