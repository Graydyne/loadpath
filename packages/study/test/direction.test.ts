import { type FaceInfo, type GeometryIndex, type Vec3, dot } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Study,
  attachGeometry,
  checkStudy,
  intentOf,
  itemSnapshot,
  loadDirection,
  loadedGeometry,
  parseStudy,
  serializeStudy,
} from "../src"
import { bracket } from "./fixtures"
import { applyAll, expectFailure, tryApply, withGeometry } from "./helpers"
import { editFileItems } from "./json"

const base = (): Study =>
  applyAll(withGeometry(), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "face.-X" },
  ])

const force = (direction: unknown) => ({
  cmd: "load.add",
  kind: "force",
  target: "face.top",
  value: "500 N",
  direction,
})

/** The direction the study's first load acts along now. */
const directionOf = (study: Study): Vec3 | undefined => {
  const load = study.items.find((i) => i.kind === "load")
  if (load === undefined) throw new Error("no load")
  return itemSnapshot(study, load).direction
}

const loadLine = (study: Study): string =>
  intentOf(study).find((l) => l.item?.startsWith("load") === true)?.sentence ?? ""

const close = (a: Vec3 | undefined, b: Vec3) => {
  expect(a).toBeDefined()
  expect(dot(a ?? [0, 0, 0], b)).toBeGreaterThan(0.9999)
}

/** The bracket with its +X end face tilted `deg` degrees about Y, as a re-export would bring it. */
const tilted = (deg: number): GeometryIndex => {
  const b = bracket()
  const r = (deg * Math.PI) / 180
  const faces = b.faces.map((f): FaceInfo =>
    f.id === "f3" && f.kind === "plane"
      ? { ...f, normal: [Math.cos(r), 0, Math.sin(r)], fingerprint: `${f.fingerprint}~` }
      : f,
  )
  return { ...b, source: { ...b.source, sha256: "tilted" }, faces }
}

describe("directions taken from the part", () => {
  it("points into the part, normal to a flat face, and turns round when reversed", () => {
    const into = applyAll(base(), [force({ normal: "face.top" })])
    close(directionOf(into), [0, 0, -1])
    expect(loadLine(into)).toMatch(/normal to .+, into the part, which is −Z \(down\)/)
    const out = applyAll(base(), [force({ normal: "face.top", reverse: true })])
    close(directionOf(out), [0, 0, 1])
    expect(loadLine(out)).toContain("out of the part")
  })

  it("runs along a hole's axis and along the straight edge two faces meet at", () => {
    close(directionOf(applyAll(base(), [force({ along: "hole1" })])), [0, 0, 1])
    close(directionOf(applyAll(base(), [force({ along: "hole1", reverse: true })])), [0, 0, -1])
    // The top of the base (+Z) meets the +X end (+X) along Y.
    const edge = applyAll(base(), [force({ along: { faces: ["f2", "f3"] } })])
    close(directionOf(edge), [0, 1, 0])
    expect(loadLine(edge)).toMatch(/along the edge where .+ meets .+, which is \+Y/)
  })

  it("refuses a curved face for normal and a flat face for along, with a fix", () => {
    const notFlat = expectFailure(tryApply(base(), force({ normal: "hole1" })))
    expect(notFlat._tag).toBe("DirectionNotPlanar")
    expect(notFlat.fix).toContain('{"along": "hole1"}')
    const noAxis = expectFailure(tryApply(base(), force({ along: "face.top" })))
    expect(noAxis._tag).toBe("DirectionNoAxis")
    expect(noAxis.message).toContain("is flat")
    const apart = expectFailure(
      tryApply(base(), force({ along: { names: ["face.top", "face.bottom"] } })),
    )
    expect(apart._tag).toBe("DirectionNoAxis")
  })

  it("says places in words, never face ids", () => {
    const study = applyAll(base(), [force({ normal: { faces: ["f2"] } })])
    const load = study.items.at(-1)
    if (load === undefined) throw new Error("no items")
    const words = [loadLine(study), itemSnapshot(study, load).sentence]
    for (const w of words) expect(w).not.toMatch(/\bf\d+\b/)
  })

  it("follows a face that tilts on re-import, where a typed vector would not", () => {
    const study = applyAll(base(), [
      {
        cmd: "load.add",
        kind: "force",
        target: "face.+X",
        value: "200 N",
        direction: { normal: "face.+X" },
      },
    ])
    close(directionOf(study), [-1, 0, 0])
    const moved = attachGeometry(study, tilted(10)).study
    const r = (10 * Math.PI) / 180
    close(directionOf(moved), [-Math.cos(r), 0, -Math.sin(r)])
    expect(checkStudy(moved).filter((p) => p.severity === "error")).toEqual([])
  })

  it("keeps the faces it was taken from in the study file", () => {
    const study = applyAll(base(), [force({ normal: "face.top" })])
    const parsed = parseStudy(serializeStudy(study))
    if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
    const reopened = attachGeometry(parsed.success, bracket()).study
    close(directionOf(reopened), [0, 0, -1])
  })

  it("is refused by the check when the file asks for a direction its faces do not give", () => {
    const study = applyAll(base(), [force({ along: "hole1" })])
    const load = study.items.find((i) => i.kind === "load")
    if (load === undefined || load.kind !== "load" || load.command.kind !== "force")
      throw new Error("no force")
    // A raw edit, as a hand-written file would carry it: a normal to a hole, which has none.
    const file = editFileItems(serializeStudy(study), (i) =>
      i.id === load.id ? { ...i, command: { ...i.command, direction: { normal: "hole1" } } } : i,
    )
    const parsed = parseStudy(file)
    if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
    const edited = attachGeometry(parsed.success, bracket()).study
    const editedLoad = edited.items.find((i) => i.id === load.id)
    if (editedLoad === undefined || editedLoad.kind !== "load") throw new Error("no load")
    const resolved = loadDirection(editedLoad, loadedGeometry(edited))
    expect(resolved !== null && Result.isFailure(resolved)).toBe(true)
    expect(checkStudy(edited).map((p) => p.code)).toContain("DirectionNotPlanar")
  })
})
