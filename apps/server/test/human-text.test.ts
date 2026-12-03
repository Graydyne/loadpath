import { type ResultSummary, decodeCommand } from "@loadpath/contracts"
import { Result } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { adviceFor, convergenceCheck, meshCheck, singularityFix } from "../src/pipeline/summary.ts"
import { example, newSession, ok, textsOf } from "./helpers.ts"

/** Agent-only text: JSON, or a command id in parentheses such as "(mesh.set)". */
const AGENT_TEXT = /\{|\(\s*[a-z]+\.[a-z]+\s*\)/
/** A count of 1000 or more without grouping ("26001 elements"). */
const UNGROUPED = /\b\d{4,}\s+(elements|nodes)\b/

const fixesOf = (s: ResultSummary) => [
  ...(s.verdict.fix === undefined ? [] : [s.verdict.fix]),
  ...s.quality.checks.flatMap((c) => (c.fix === undefined ? [] : [c.fix])),
  ...s.singularities.flatMap((g) => (g.fix === undefined ? [] : [g.fix])),
]

let summary: ResultSummary
beforeAll(async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "selection.name",
    name: "holes.mount",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "-Z",
  })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  summary = (await ok(session, { cmd: "study.run" })).value as ResultSummary
}, 120_000)

describe("human-facing summary text", () => {
  it("never contains JSON or a command id; the command is in a separate fix field", () => {
    expect(textsOf(summary).filter((t) => AGENT_TEXT.test(t))).toEqual([])
    // No target is set: the note says so in words, the fix carries the command.
    expect(summary.verdict.notes.join(" ")).toMatch(/target/)
    expect(summary.verdict.fix).toMatchObject({ cmd: "study.set" })
  })

  it("carries fixes that are valid commands", () => {
    const fixes = fixesOf(summary)
    expect(fixes.length).toBeGreaterThan(0)
    for (const fix of fixes) expect(Result.isSuccess(decodeCommand(fix))).toBe(true)
  })

  it("keeps the convergence warning and generic singularity advice in plain words", () => {
    const check = convergenceCheck({
      growthPct: 12,
      unconverged: ["the inside corner (+9%)"],
      hotSpots: 2,
    })
    expect(check.status).toBe("warn")
    expect(check.message).not.toMatch(AGENT_TEXT)
    expect(check.fix).toEqual({ cmd: "mesh.set", size: "fine" })
    const unknownCause = {
      kind: "singularity",
      growthPct: 40,
      cause: null,
      spot: { at: [10, 20, 30] },
    } as unknown as Parameters<typeof adviceFor>[0]
    expect(adviceFor(unknownCause, 2)).toBe("Refine the mesh here and run again.")
    const fix = singularityFix(unknownCause, 2)
    expect(fix).toMatchObject({ cmd: "mesh.refine", size: "1 mm" })
    expect(Result.isSuccess(decodeCommand(fix))).toBe(true)
  })

  it("groups element counts", () => {
    const check = meshCheck({
      nodes: 41000,
      elements: 26001,
      minSICN: 0.41,
      fractionBelow02: 0.002,
    } as Parameters<typeof meshCheck>[0])
    expect(check.message).toContain("26,001 elements")
    expect(check.message).not.toMatch(UNGROUPED)
    expect(textsOf(summary).filter((t) => UNGROUPED.test(t))).toEqual([])
  })
})
