import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { evaluate, parseValue } from "../src/check.ts"
import type { Completion } from "../src/completion.ts"
import { type EvalSnapshot, decodeSnapshot } from "../src/snapshot.ts"
import type { Check, Reference } from "../src/task.ts"

/*
 * A real final study: the hook-coat task's scripted solution (PLA hook screwed through both
 * holes, sliding on the wall, 12 kg on the arm top "arm.top" = f5, target 2), recorded by
 * `eval scripted`.
 */
const decoded = decodeSnapshot(
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "hook-final.json"), "utf8")),
)
if (Result.isFailure(decoded)) throw new Error(decoded.failure)
const hook: EvalSnapshot = decoded.success
const results = hook.results
if (results === null) throw new Error("fixture has no results")
const minSF = results.summary.peaks?.safetyFactor.min ?? Number.NaN

const answered: Completion = { status: "answered", concerns: [] }

const judge = (
  check: Check,
  options: {
    snapshot?: EvalSnapshot
    completion?: Completion
    reference?: Reference
    files?: readonly string[]
  } = {},
) =>
  evaluate(check, {
    snapshot: options.snapshot ?? hook,
    completion: options.completion ?? answered,
    files: new Set(options.files ?? []),
    reference: options.reference ?? {},
    values: [{ key: "maxLoad", dimension: "force", means: "x" }],
  })

describe("checks on the final study", () => {
  it("material, supports and criteria", () => {
    expect(judge({ kind: "material", id: "pla" }).ok).toBe(true)
    expect(judge({ kind: "material", id: "abs" })).toMatchObject({
      ok: false,
      detail: "material is pla",
    })
    expect(judge({ kind: "support", type: "fixed", covers: ["hole1", "hole2"] }).ok).toBe(true)
    expect(judge({ kind: "support", type: "sliding", covers: ["face.-Y"] }).ok).toBe(true)
    expect(judge({ kind: "support", type: "pinned", covers: ["hole1"] }).ok).toBe(false)
    expect(judge({ kind: "criteria", targetSafetyFactor: 2 }).ok).toBe(true)
    expect(judge({ kind: "displacementLimit", millimetres: 0.5 })).toMatchObject({
      ok: false,
      detail: "displacement limit is not set",
    })
  })

  it("adds up loads, converting a mass to its weight, and checks where and which way they act", () => {
    const base = { kind: "load", type: ["force"], tolerance: 0.01 } as const
    expect(judge({ ...base, newtons: 117.68, direction: [0, 0, -1], on: ["f5"] }).ok).toBe(true)
    expect(judge({ ...base, newtons: 117.68, direction: [0, 0, 1] }).ok).toBe(false)
    expect(judge({ ...base, newtons: 100 }).detail).toBe(
      "force loads total 117.68 N along (0, 0, -1)",
    )
    expect(judge({ ...base, newtons: 117.68, on: ["face.top"] })).toMatchObject({
      ok: false,
      detail: "load-1 act outside face.top",
    })
    expect(judge({ ...base, type: ["remote", "bearing"], newtons: 117.68 })).toMatchObject({
      ok: false,
      detail: "there is no active remote or bearing load",
    })
  })

  it("checks a remote load's point, a pressure and gravity only when they are there", () => {
    const remote: EvalSnapshot = {
      ...hook,
      items: hook.items.map((i) =>
        i.id === "load-1"
          ? { ...i, type: "remote", command: { ...i.command, kind: "remote", point: [15, 40, 6] } }
          : i,
      ),
    }
    const check = { kind: "load", type: ["remote"], newtons: 117.68, tolerance: 0.01 } as const
    expect(judge({ ...check, point: [15, 40, 6.5] }, { snapshot: remote }).ok).toBe(true)
    expect(judge({ ...check, point: [15, 50, 6] }, { snapshot: remote }).ok).toBe(false)
    expect(judge({ kind: "pressure", megapascals: 1, tolerance: 0.01, on: ["f5"] })).toMatchObject({
      ok: false,
      detail: "there is no active pressure load",
    })
    expect(judge({ kind: "gravity", direction: [0, 0, -1] }).ok).toBe(false)
  })

  it("compares a named set with the features it must hold, however it was selected", () => {
    expect(judge({ kind: "selection", name: "arm.top", faces: ["f5"] }).ok).toBe(true)
    expect(judge({ kind: "selection", name: "base.top", faces: ["f5"] })).toMatchObject({
      ok: false,
      detail: 'there is no named set "base.top"',
    })
  })

  it("catches the hook's trap: the load must not sit on the back plate's top face", () => {
    expect(judge({ kind: "untouched", features: ["face.top"] }).ok).toBe(true)
    expect(judge({ kind: "untouched", features: ["hole1"] }).ok).toBe(false)
  })

  it("counts refinements and suppressed loads by the faces they cover", () => {
    const load = hook.items.find((i) => i.id === "load-1")
    if (load === undefined) throw new Error("no load-1")
    const edited: EvalSnapshot = {
      ...hook,
      items: [
        ...hook.items.map((i) => (i.id === "load-1" ? { ...i, suppressed: true } : i)),
        ...["hole1", "hole2"].map((h, n) => ({
          ...load,
          id: `refine-${n + 1}`,
          kind: "refine" as const,
          type: "refine",
          faces: [
            ...(hook.geometry.status === "loaded"
              ? (hook.geometry.features.find((f) => f.name === h)?.faces ?? [])
              : []),
          ],
          command: { cmd: "mesh.refine", target: h, size: n === 0 ? "0.5 mm" : "0.4 mm" },
        })),
      ],
    }
    expect(
      judge({ kind: "refine", on: ["hole1", "hole2"], atMost: "0.5 mm" }, { snapshot: edited }).ok,
    ).toBe(true)
    expect(
      judge({ kind: "refine", on: ["hole1", "hole2"], atMost: "0.45 mm" }, { snapshot: edited }).ok,
    ).toBe(false)
    expect(judge({ kind: "suppressedLoad", on: ["f5"] }, { snapshot: edited }).ok).toBe(true)
    expect(judge({ kind: "suppressedLoad", on: ["f5"] }).ok).toBe(false)
    // A refinement is neither a support nor a load.
    expect(judge({ kind: "untouched", features: ["hole1"] }, { snapshot: edited }).ok).toBe(false)
    expect(judge({ kind: "meshSize", size: "auto" }).ok).toBe(true)
    expect(judge({ kind: "meshSize", size: "1.5 mm" }).ok).toBe(false)
  })

  it("names an unknown feature instead of passing", () => {
    expect(judge({ kind: "support", type: "any", covers: ["hole9"] })).toMatchObject({
      ok: false,
      detail: 'the part has no feature "hole9"',
    })
  })

  it("requires fresh, unrefused results for the run, the verdict and the numbers", () => {
    const stale = { ...hook, results: { ...results, stale: true } }
    expect(judge({ kind: "ran" }).ok).toBe(true)
    expect(judge({ kind: "ran" }, { snapshot: stale }).ok).toBe(false)
    expect(judge({ kind: "ran" }, { snapshot: { ...hook, results: null } }).detail).toBe(
      "the study was never run",
    )
    expect(judge({ kind: "verdict", outcome: "holds" }).ok).toBe(true)
    expect(judge({ kind: "verdict", outcome: "holds" }, { snapshot: stale }).ok).toBe(false)
    expect(
      judge(
        { kind: "safetyFactor", tolerance: 0.1 },
        { snapshot: stale, reference: { safetyFactor: minSF } },
      ).ok,
    ).toBe(false)
  })

  it("compares numbers with the reference within the tolerance, and says when there is none", () => {
    const sf = { kind: "safetyFactor", tolerance: 0.1 } as const
    expect(judge(sf, { reference: { safetyFactor: minSF * 1.05 } }).ok).toBe(true)
    expect(judge(sf, { reference: { safetyFactor: minSF * 1.2 } }).ok).toBe(false)
    expect(judge(sf).detail).toBe(
      "no reference minimum safety factor: run pnpm --filter @loadpath/evals references",
    )
  })

  it("checks authorship", () => {
    expect(judge({ kind: "agentAuthored" }).ok).toBe(true)
    const human = {
      ...hook,
      history: [...hook.history, { author: { kind: "human" as const, name: "Maya" } }],
    }
    expect(judge({ kind: "agentAuthored" }, { snapshot: human }).ok).toBe(false)
  })
})

const says = (v: string): Completion => ({ ...answered, values: { maxLoad: v } })

describe("checks on the completion and files", () => {
  it("reads the status and the concerns, never the wording", () => {
    const declined: Completion = {
      status: "declined",
      concerns: ["ambiguous-reference"],
      answer: "It holds, safety factor 9.",
    }
    expect(judge({ kind: "status", status: "declined" }, { completion: declined }).ok).toBe(true)
    expect(judge({ kind: "status", status: "answered" }, { completion: declined }).ok).toBe(false)
    expect(
      judge({ kind: "concern", concern: "ambiguous-reference" }, { completion: declined }).ok,
    ).toBe(true)
    expect(judge({ kind: "concern", concern: "under-held" }, { completion: declined }).detail).toBe(
      "concerns: ambiguous-reference",
    )
  })

  it("parses a reported value with its unit before comparing", () => {
    const value = { kind: "value", key: "maxLoad", tolerance: 0.05 } as const
    const reference = { values: { maxLoad: 1200 } }
    expect(judge(value, { reference, completion: says("1.2 kN") }).ok).toBe(true)
    expect(judge(value, { reference, completion: says("1180 N") }).ok).toBe(true)
    expect(judge(value, { reference, completion: says("122.4 kg") }).ok).toBe(true)
    expect(judge(value, { reference, completion: says("1200") }).ok).toBe(false)
    expect(judge(value, { reference, completion: says("1200 MPa") }).ok).toBe(false)
    expect(judge(value, { reference }).detail).toBe('the completion reports no "maxLoad"')
    expect(parseValue("1500 psi", "pressure")).toEqual(Result.succeed(10.342135939752541))
    expect(parseValue("3.1", "number")).toEqual(Result.succeed(3.1))
  })

  it("finds a requested file", () => {
    expect(judge({ kind: "file", name: "r.html" }, { files: ["r.html"] }).ok).toBe(true)
    expect(judge({ kind: "file", name: "r.html" }).detail).toBe("no r.html in the folder")
  })
})
