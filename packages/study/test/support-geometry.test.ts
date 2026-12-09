import { type FaceInfo, type GeometryIndex, fingerprintOf, formatVector } from "@loadpath/contracts"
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
import { editFileItems } from "./json"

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
  const file = editFileItems(serializeStudy(study), (s) =>
    s.id === "support-2" ? { ...s, command: { ...s.command, kind: "sliding" } } : s,
  )
  const parsed = parseStudy(file, "old.loadpath.json")
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
  return attachGeometry(parsed.success, bracket()).study
}

/** The bracket re-exported with hole1's bore as a spline surface: same faces, no cylinder axis. */
const asSpline = (f: FaceInfo): FaceInfo => {
  if (f.id !== "f9" && f.id !== "f10") return f
  const { id, area, centroid, bbox, adjacent } = f
  const spline = { kind: "other", id, area, centroid, bbox, adjacent } as const
  return { ...spline, fingerprint: fingerprintOf(spline) }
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
    expect(e._tag).toBe("SlidingNeedsPlane")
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
    expect(problem?.fix).toContain('"id":"support-2"')
    expect(hasErrors(problems)).toBe(true)
  })

  // The solver refuses a bearing force with any component along the hole axis, so apply and
  // check refuse it first, with the same code a run would.
  it.each<string | readonly number[]>(["-Z", [1, 0, 1]])(
    "refuses a bearing load directed %j, partly along hole1's axis",
    (dir) => {
      const e = expectFailure(
        tryApply(withGeometry(), {
          cmd: "load.add",
          kind: "bearing",
          target: "hole1",
          value: "1 kN",
          direction: dir,
        }),
      )
      expect(e._tag).toBe("BearingAlongAxis")
      expect(e.message).not.toMatch(FACE_ID)
      expect(e.fix).toContain("perpendicular")
    },
  )

  it("refuses an item.update that turns a bearing load along its hole's axis", () => {
    const study = applyAll(withGeometry(), [
      ...holdAndLoad,
      { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+X" },
    ])
    const e = expectFailure(
      tryApply(study, { cmd: "item.update", id: "load-2", patch: { direction: "+Z" } }),
    )
    expect(e._tag).toBe("BearingAlongAxis")
  })

  it("check reports a bearing load along its hole's axis as an error, with a fix", () => {
    const study = applyAll(withGeometry(), [
      ...holdAndLoad,
      { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+X" },
    ])
    const file = editFileItems(serializeStudy(study), (i) =>
      i.id === "load-2" ? { ...i, command: { ...i.command, direction: "-Z" } } : i,
    )
    const parsed = parseStudy(file, "old.loadpath.json")
    if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
    const problems = checkStudy(attachGeometry(parsed.success, bracket()).study)
    const problem = problems.find((p) => p.code === "BearingAlongAxis")
    expect(problem).toMatchObject({ severity: "error", items: ["load-2"] })
    expect(problem?.message).not.toMatch(FACE_ID)
    expect(problem?.fix).toContain('"id":"load-2"')
  })

  // On half a bore, contact pressure can only push the side the faces cover; the solver refuses a
  // load that points away from them, so apply and check refuse it first.
  it("accepts a bearing load on half a bore that points into it", () => {
    const study = applyAll(withGeometry(), [
      ...holdAndLoad,
      { cmd: "load.add", kind: "bearing", target: "f9", value: "1 kN", direction: "+Y" },
    ])
    expect(checkStudy(study)).toEqual([])
  })

  it("refuses a bearing load on half a bore that points away from it", () => {
    const e = expectFailure(
      tryApply(withGeometry(), {
        cmd: "load.add",
        kind: "bearing",
        target: "f9",
        value: "1 kN",
        direction: "-Y",
      }),
    )
    expect(e._tag).toBe("BearingFacesMissLoad")
    expect(e.message).not.toMatch(FACE_ID)
    expect(e.fix).toContain("hole1")
  })

  // A re-exported bore that comes back as a spline changes its fingerprint (the kind is part of
  // it), so the item is lost and reported, never kept on faces that cannot carry it.
  it.each([
    ["support-2", { cmd: "support.add", kind: "pinned", target: "hole1" }],
    [
      "load-2",
      { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+X" },
    ],
  ] as const)("reports %s as lost when its bore comes back as a spline", (id, command) => {
    const study = applyAll(withGeometry(), [...holdAndLoad, command])
    expect(checkStudy(study)).toEqual([])
    const after = attachGeometry(study, boreAsSpline()).study
    const problem = checkStudy(after).find((p) => p.items?.some((i) => i === id))
    expect(problem).toMatchObject({ code: "SelectorUnresolved", severity: "error" })
    expect(problem?.message).toContain("lost its faces")
    expect(problem?.message).not.toMatch(FACE_ID)
  })
})

/** The bracket with hole1 tilted 17° about Y: its axis is (0.2924, 0, 0.9563), not a round one. */
const TILT = (17 * Math.PI) / 180
const TILTED_AXIS = [Math.sin(TILT), 0, Math.cos(TILT)] as const
const tiltBore = (f: FaceInfo): FaceInfo =>
  (f.id === "f9" || f.id === "f10") && f.kind === "cylinder"
    ? {
        ...f,
        // Through the faces' mid-height, so the centroids stay square to the axis.
        axis: {
          origin: [f.axis.origin[0], f.axis.origin[1], f.centroid[2]],
          direction: TILTED_AXIS,
        },
      }
    : f
const tiltedHole = (): GeometryIndex => {
  const index = bracket()
  return { ...index, faces: index.faces.map(tiltBore) }
}

/** What an agent can type after reading a vector in a reply: its printed digits. */
const printed = (v: readonly number[]): readonly number[] =>
  formatVector(v)
    .slice(1, -1)
    .split(", ")
    .map((s) => Number(s.replace("−", "-")))

// An agent reads a hole's axis in geometry.query (printed to 0.001) and gives a bearing load the
// direction square to it. Those digits are a few hundredths of a degree off square: the study
// turns the direction square to the axis, says so, and the solver gets the exact one.
const addBearing = (direction: unknown) =>
  tryApply(withGeometry(tiltedHole()), {
    cmd: "load.add",
    kind: "bearing",
    target: "hole1",
    value: "1 kN",
    direction,
  })

describe("a bearing load across a tilted hole, from the axis as printed", () => {
  const [ax = 0, , az = 0] = printed(TILTED_AXIS)
  const across = [az, 0, -ax]

  it("accepts it, stores the direction made square to the axis, and says so", () => {
    const applied = addBearing(across)
    if (Result.isFailure(applied)) throw new Error(applied.failure.message)
    const item = applied.success.study.items.find((i) => i.id === "load-1")
    const command = item?.kind === "load" ? item.command : undefined
    const stored = command !== undefined && "direction" in command ? command.direction : undefined
    if (stored === undefined || !("vector" in stored)) throw new Error("no fixed direction")
    const [dx, dy, dz] = stored.vector
    const axial = dx * TILTED_AXIS[0] + dy * TILTED_AXIS[1] + dz * TILTED_AXIS[2]
    expect(Math.abs(axial)).toBeLessThan(1e-12)
    expect(applied.success.entry.sentence).toMatch(/square to the hole's axis/)
    const codes = checkStudy(applied.success.study).map((p) => p.code)
    expect(codes).not.toContain("BearingAlongAxis")
    expect(codes).not.toContain("BearingFacesMissLoad")
  })

  it("turns it square on item.update too, and says so", () => {
    const study = applyAll(withGeometry(tiltedHole()), [
      { cmd: "load.add", kind: "bearing", target: "hole1", value: "1 kN", direction: "+Y" },
    ])
    const applied = tryApply(study, {
      cmd: "item.update",
      id: "load-1",
      patch: { direction: across },
    })
    if (Result.isFailure(applied)) throw new Error(applied.failure.message)
    expect(applied.success.entry.sentence).toMatch(/turned 0\.0153° square to the hole's axis/)
  })

  it("still refuses a direction well off square to the axis", () => {
    const off = (5 * Math.PI) / 180
    const e = expectFailure(addBearing([Math.cos(TILT + off), 0, -Math.sin(TILT + off)]))
    expect(e._tag).toBe("BearingAlongAxis")
    // The fix offers the nearest direction square to the axis, ready to paste.
    expect(e.fix).toContain("[0.9563, 0, -0.2924]")
  })
})
