import type { FaceInfo, GeometryIndex } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Study,
  attachGeometry,
  checkStudy,
  hasErrors,
  parseStudy,
  serializeStudy,
} from "../src"
import { bracket } from "./fixtures"
import { applyAll, expectFailure, tryApply, withGeometry } from "./helpers"

/*
 * Which faces each support and bearing load fits (SolidWorks convention): Roller/Slider needs
 * flat faces, Fixed Hinge and bearing loads need cylindrical ones. apply, check and run share the
 * one rule, so a study that passes check never fails run over face shapes.
 */

const FACE_ID = /\b[fe]\d+\b/

const holdAndLoad = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "face.-X" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
]

/** A study file written before the rule, edited so support-2 is a sliding support on hole1. */
const oldFileWithSlidingOnHole = (): Study => {
  const study = applyAll(withGeometry(), [
    ...holdAndLoad,
    { cmd: "support.add", kind: "fixed", target: "hole1" },
  ])
  const file = JSON.parse(serializeStudy(study)) as {
    supports: { id: string; command: { kind: string } }[]
  }
  for (const s of file.supports) if (s.id === "support-2") s.command.kind = "sliding"
  const parsed = parseStudy(JSON.stringify(file), "old.loadpath.json")
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
  return attachGeometry(parsed.success, bracket()).study
}

/** The bracket re-exported with hole1's bore as a spline surface: same faces, no cylinder axis. */
const asSpline = (f: FaceInfo): FaceInfo => {
  if (f.id !== "f9" && f.id !== "f10") return f
  const { axis: _axis, radius: _radius, ...rest } = f
  return { ...rest, kind: "other" }
}
const boreAsSpline = (): GeometryIndex => {
  const index = bracket()
  return { ...index, faces: index.faces.map(asSpline) }
}

describe("support and bearing face shapes", () => {
  it("refuses a sliding support on a hole when it is added", () => {
    const e = expectFailure(
      tryApply(withGeometry(), { cmd: "support.add", kind: "sliding", target: "hole1" }),
    )
    expect(e.code).toBe("SlidingNeedsPlane")
    expect(e.message).not.toMatch(FACE_ID)
    expect(e.fix).toContain("pinned")
  })

  it("accepts a sliding support on flat faces and a pinned support on a hole", () => {
    const study = applyAll(withGeometry(), [
      ...holdAndLoad,
      { cmd: "support.add", kind: "sliding", target: "face.bottom" },
      { cmd: "support.add", kind: "pinned", target: "hole1" },
    ])
    expect(checkStudy(study)).toEqual([])
  })

  it("check reports a sliding support on a hole as an error, with a fix", () => {
    const problems = checkStudy(oldFileWithSlidingOnHole())
    const problem = problems.find((p) => p.code === "SlidingNeedsPlane")
    expect(problem).toMatchObject({ severity: "error", items: ["support-2"] })
    expect(problem?.message).not.toMatch(FACE_ID)
    expect(problem?.fix).toContain('"id": "support-2"')
    expect(hasErrors(problems)).toBe(true)
  })

  it("check reports a pinned support whose faces stop being cylindrical after a re-import", () => {
    const study = applyAll(withGeometry(), [
      ...holdAndLoad,
      { cmd: "support.add", kind: "pinned", target: "hole1" },
    ])
    expect(checkStudy(study)).toEqual([])
    const after = attachGeometry(study, boreAsSpline()).study
    expect(after.supports[1]?.target.status).toBe("ok")
    const problem = checkStudy(after).find((p) => p.code === "TargetNotCylindrical")
    expect(problem).toMatchObject({ severity: "error", items: ["support-2"] })
    expect(problem?.message).not.toMatch(FACE_ID)
    expect(problem?.fix).toContain('"id": "support-2"')
  })

  it("check reports a bearing load whose faces stop being cylindrical after a re-import", () => {
    const study = applyAll(withGeometry(), [
      ...holdAndLoad,
      { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+X" },
    ])
    expect(checkStudy(study)).toEqual([])
    const after = attachGeometry(study, boreAsSpline()).study
    const problem = checkStudy(after).find((p) => p.code === "TargetNotCylindrical")
    expect(problem).toMatchObject({ severity: "error", items: ["load-2"] })
    expect(problem?.message).not.toMatch(FACE_ID)
  })
})
