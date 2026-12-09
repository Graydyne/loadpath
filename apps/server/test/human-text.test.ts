import { EdgeIdSchema, FaceIdSchema, type StaticSummary, decodeCommand } from "@loadpath/contracts"
import { Result } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { adviceFor, convergenceCheck, meshCheck } from "../src/pipeline/summary.ts"
import { example, newSession, ok, textsOf, solve } from "./helpers.ts"

/** Agent-only text: JSON, or a command id in parentheses such as "(mesh.set)". */
const AGENT_TEXT = /\{|\(\s*[a-z]+\.[a-z]+\s*\)/
/** A count of 1000 or more without grouping ("26001 elements"). */
const UNGROUPED = /\b\d{4,}\s+(elements|nodes)\b/

const fixesOf = (s: StaticSummary) => [
  ...(s.verdict.fix === undefined ? [] : [s.verdict.fix]),
  ...s.quality.checks.flatMap((c) => (c.fix === undefined ? [] : [c.fix])),
  ...s.singularities.flatMap((g) => (g.fix === undefined ? [] : [g.fix])),
]

let summary: StaticSummary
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
  summary = await solve(session)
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
      reported: {
        at: [30, 5, 5],
        region: "the inside corner",
        localSize: 2,
        quantity: "safetyFactor",
        before: 2.5,
        after: 2.2,
        refined: true,
      },
      unconverged: [{ at: [30, 5, 5], region: "the inside corner", localSize: 2, growthPct: 9 }],
      hotSpots: 2,
      largestError: { region: "the inside corner", value: 0.3 },
      averaging: { averaged: 100, element: 130 },
    })
    expect(check.status).toBe("fail")
    expect(check.message).not.toMatch(AGENT_TEXT)
    expect(check.fix).toMatchObject({ cmd: "mesh.refine", size: "1 mm" })
    expect(Result.isSuccess(decodeCommand(check.fix))).toBe(true)
    // A singularity's advice is a modelling change in words, never "refine here".
    const face = FaceIdSchema.make("f1")
    for (const cause of [
      { kind: "sharpEdge", edge: EdgeIdSchema.make("e1") },
      { kind: "supportBoundary", face, support: "fixed" },
      { kind: "supportBoundary", face, support: "pinned" },
      { kind: "loadBoundary", face },
    ] as const) {
      expect(adviceFor(cause, 2)).not.toMatch(AGENT_TEXT)
      expect(adviceFor(cause, 2)).not.toMatch(/refin/i)
    }
  })

  it("groups element counts", () => {
    const check = meshCheck({
      nodes: 41000,
      elements: 26001,
      minSICN: 0.41,
      meanSICN: 0.8,
      fractionBelow02: 0.002,
      worst: [],
      surfaceFixes: [],
    })
    expect(check.message).toContain("26,001 elements")
    expect(check.message).not.toMatch(UNGROUPED)
    expect(textsOf(summary).filter((t) => UNGROUPED.test(t))).toEqual([])
  })

  it("says which face failed to mesh and what meshed it", () => {
    const check = meshCheck({
      nodes: 41000,
      elements: 26001,
      minSICN: 0.41,
      meanSICN: 0.8,
      fractionBelow02: 0.002,
      worst: [],
      surfaceFixes: [
        {
          face: FaceIdSchema.make("f252"),
          error: "Impossible to mesh periodic surface 252",
          algorithm: "Frontal-Delaunay",
          curvatureFloor: 0.5,
        },
      ],
    })
    expect(check.status).toBe("pass")
    expect(check.message).toContain(
      "f252 did not mesh (Impossible to mesh periodic surface 252); Loadpath re-meshed that face alone with Frontal-Delaunay, curvature sizing held to 0.5 of the element size.",
    )
  })
})
