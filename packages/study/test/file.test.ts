import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { attachGeometry, checkStudy, parseStudy, serializeStudy } from "../src"
import { agent, bracket } from "./fixtures"
import { apply, applyAll, bracketStudy, expectFailure } from "./helpers"

const fullStudy = () =>
  applyAll(
    bracketStudy(),
    [
      {
        cmd: "study.set",
        targetSafetyFactor: 2,
        maxDisplacement: "0.5 mm",
        name: "Bracket static",
      },
      { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
      {
        cmd: "load.add",
        kind: "remote",
        target: "face.+X",
        value: "5 kg",
        direction: [0, 0, -1],
        point: [80, 20, 2.5],
      },
      { cmd: "mesh.set", size: "fine" },
      { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" },
      { cmd: "item.suppress", id: "load-2", suppressed: true },
      {
        cmd: "material.assign",
        custom: {
          name: "Delrin",
          E: "3.1 GPa",
          nu: 0.35,
          density: "1.41 g/cm^3",
          yield: "70 MPa",
          printed: true,
        },
      },
    ],
    agent,
  )

const parse = (text: string) => {
  const r = parseStudy(text, "bracket.loadpath.json")
  if (Result.isFailure(r)) throw new Error(`${r.failure.message} ${r.failure.fix}`)
  return r.success
}

describe("study file", () => {
  it("round-trips byte for byte", () => {
    const text = serializeStudy(fullStudy())
    expect(serializeStudy(parse(text))).toBe(text)
  })

  it("writes keys in a fixed order, 2-space indent, units as authored", () => {
    const text = serializeStudy(fullStudy())
    const topKeys = Object.keys(JSON.parse(text) as object)
    expect(topKeys).toEqual([
      "format",
      "version",
      "name",
      "geometry",
      "selections",
      "material",
      "supports",
      "loads",
      "mesh",
      "criteria",
      "counters",
      "history",
    ])
    expect(text.startsWith('{\n  "format": "loadpath.study",\n  "version": 1,\n')).toBe(true)
    expect(text).toContain('"value": "5 kg"')
    expect(text).toContain('"maxDisplacement": "0.5 mm"')
    expect(text).toContain('"geometry": {\n    "kind": "step",\n    "path": "bracket.step"')
    const firstLoad = (JSON.parse(text) as { loads: Record<string, unknown>[] }).loads[0] ?? {}
    expect(Object.keys(firstLoad)).toEqual(["id", "command", "target", "suppressed", "createdBy"])
  })

  it("opens detached; re-attaching geometry restores a runnable study", () => {
    const opened = parse(serializeStudy(bracketStudy()))
    expect(opened.geometry.status).toBe("detached")
    expect(checkStudy(opened).map((p) => p.code)).toEqual(["NoGeometry"])
    const { study, report } = attachGeometry(opened, bracket())
    expect(report.lost).toEqual([])
    expect(checkStudy(study)).toEqual([])
    expect(study.geometry.status === "loaded" && study.geometry.source.path).toBe("bracket.step")
  })

  it("keeps counters so ids are not reused after reopening", () => {
    const study = applyAll(bracketStudy(), [{ cmd: "item.remove", id: "load-1" }])
    const reopened = attachGeometry(parse(serializeStudy(study)), bracket()).study
    expect(
      apply(reopened, {
        cmd: "load.add",
        kind: "force",
        target: "face.top",
        value: "1 N",
        direction: "-Z",
      }).created,
    ).toEqual(["load-2"])
  })

  it("keeps who set the material and named sets, and each change's sentence", () => {
    const study = applyAll(
      bracketStudy(),
      [
        { cmd: "material.assign", material: "petg" },
        { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
      ],
      agent,
    )
    const opened = parseStudy(serializeStudy(study))
    if (Result.isFailure(opened)) throw new Error(opened.failure.message)
    expect(opened.success.material?.createdBy).toEqual(agent)
    expect(opened.success.selections[0]?.createdBy).toEqual(study.selections[0]?.createdBy)
    expect(opened.success.history.at(-1)?.sentence).toBe("Updated Force-1: 500 N → 750 N")
  })

  it("gives history entries from older files a sentence without face ids", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "pressure", target: { faces: ["f3"] }, value: "1 MPa" },
    ])
    const old = JSON.parse(serializeStudy(study)) as { history: Record<string, unknown>[] }
    for (const entry of old.history) delete entry["sentence"]
    const opened = parseStudy(JSON.stringify(old))
    if (Result.isFailure(opened)) throw new Error(opened.failure.message)
    expect(opened.success.history.at(-1)?.sentence).toBe("Added pressure 1 MPa on 1 face")
  })

  it("reports invalid JSON", () => {
    const e = expectFailure(parseStudy("{ nope", "a.loadpath.json"))
    expect(e.code).toBe("StudyFileInvalid")
    expect(e.message).toMatch(/^a\.loadpath\.json: not valid JSON/)
  })

  it("reports a file that is not a study", () => {
    expect(expectFailure(parseStudy('{"hello": 1}')).message).toContain(
      'expected "format": "loadpath.study"',
    )
  })

  it("reports a file from a newer version", () => {
    const text = serializeStudy(bracketStudy()).replace('"version": 1', '"version": 7')
    const e = expectFailure(parseStudy(text))
    expect(e.message).toContain("format version 7")
    expect(e.fix).toContain("Update Loadpath")
  })

  it("names the bad field and why", () => {
    const text = serializeStudy(bracketStudy()).replace('"value": "500 N"', '"value": "500"')
    const e = expectFailure(parseStudy(text, "b.loadpath.json"))
    expect(e.message).toContain(
      'Invalid b.loadpath.json: field "loads[0].command.value": "500" has no unit',
    )
  })

  it("rejects inconsistent ids", () => {
    const text = serializeStudy(bracketStudy()).replace('"load": 1', '"load": 0')
    expect(expectFailure(parseStudy(text)).message).toContain(
      "counters.load is 0 but item load-1 exists",
    )
  })
})
