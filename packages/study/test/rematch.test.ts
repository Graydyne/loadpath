import { describe, expect, it } from "vitest"
import { attachGeometry, formatSelectorOf, itemsOf, targetFaces } from "./rematch-helpers"
import { bracket } from "./fixtures"
import { applyAll, bracketStudy, withGeometry } from "./helpers"

describe("attachGeometry re-matching", () => {
  it("re-matches every target when faces are renumbered (same shape)", () => {
    const { study, report } = attachGeometry(bracketStudy(), bracket({ idOffset: 100 }))
    expect(report.lost).toEqual([])
    expect(report.ambiguous).toEqual([])
    expect(report.matched.find((m) => "selection" in m.target)).toMatchObject({
      target: { selection: "holes.mount" },
      from: ["f9", "f10", "f11", "f12"],
      to: ["f109", "f110", "f111", "f112"],
      score: 1,
    })
    expect(targetFaces(itemsOf(study, "support")[0]?.target)).toEqual([
      "f109",
      "f110",
      "f111",
      "f112",
    ])
    expect(targetFaces(itemsOf(study, "load")[0]?.target ?? undefined)).toEqual(["f108"])
  })

  it("follows faces by similarity when the part gets thicker", () => {
    const study = applyAll(bracketStudy(), [
      { cmd: "load.add", kind: "pressure", target: "f2", value: "1 MPa" },
    ])
    const { study: next, report } = attachGeometry(study, bracket({ thickness: 6, idOffset: 50 }))
    expect(report.lost).toEqual([])
    expect(report.ambiguous).toEqual([])
    const pressure = report.matched.find((m) => "item" in m.target && m.target.item === "load-2")
    expect(pressure?.to).toEqual(["f52"])
    expect(pressure?.score).toBeLessThan(1)
    expect(pressure?.score).toBeGreaterThan(0.8)
    expect(itemsOf(next, "load")[1]?.target?.selector).toEqual({
      by: "name",
      name: "f52",
      member: null,
    })
    expect(pressure?.note).toBe('"f2" is now "f52"')
    expect(next.geometry.status === "loaded" && next.geometry.source.sha256).toBe("sha-6-2")
  })

  it("renames every name in a name list when hole numbering shifts", () => {
    const study = applyAll(withGeometry(), [
      { cmd: "support.add", kind: "fixed", target: { names: ["hole1", "hole2"] } },
    ])
    const changed = bracket({
      holes: [
        [35, 4],
        [35, 12],
        [35, 28],
      ],
      idOffset: 200,
    })
    const { study: next } = attachGeometry(study, changed)
    expect(formatSelectorOf(itemsOf(next, "support")[0]?.target)).toBe("hole2, hole3")
  })

  it("renames a feature selector when hole numbering shifts", () => {
    const study = applyAll(withGeometry(), [{ cmd: "support.add", kind: "fixed", target: "hole1" }])
    // A new hole at y = 4 sorts first, so the old hole1 becomes hole2.
    const changed = bracket({
      holes: [
        [35, 4],
        [35, 12],
        [35, 28],
      ],
      idOffset: 200,
    })
    const { study: next, report } = attachGeometry(study, changed)
    expect(formatSelectorOf(itemsOf(next, "support")[0]?.target)).toBe("hole2")
    expect(report.matched.find((m) => "item" in m.target)?.note).toBe('"hole1" is now "hole2"')
  })

  it("asks for confirmation when two new faces fit equally well", () => {
    const study = applyAll(withGeometry(bracket({ holes: [[35, 20]] })), [
      { cmd: "support.add", kind: "fixed", target: "hole1" },
    ])
    const { study: next, report } = attachGeometry(
      study,
      bracket({
        holes: [
          [35, 12],
          [35, 28],
        ],
      }),
    )
    expect(report.ambiguous.map((a) => a.target)).toEqual([{ item: "support-1" }])
    expect(report.ambiguous[0]?.candidates.length).toBeGreaterThanOrEqual(2)
    expect(itemsOf(next, "support")[0]?.target.status).toBe("needs-confirmation")
  })

  it("marks a target lost when nothing similar remains, and keeps its old faces", () => {
    const study = applyAll(withGeometry(), [{ cmd: "support.add", kind: "fixed", target: "hole2" }])
    const { study: next, report } = attachGeometry(study, bracket({ holes: [] }))
    expect(report.lost).toEqual([
      { target: { item: "support-1" }, from: ["f11", "f12"], was: "the back hole in the base" },
    ])
    expect(itemsOf(next, "support")[0]?.target.status).toBe("lost")
    expect(targetFaces(itemsOf(next, "support")[0]?.target)).toEqual(["f11", "f12"])
  })

  it("targets that name a set follow the set", () => {
    const { report } = attachGeometry(bracketStudy(), bracket({ idOffset: 10 }))
    expect(
      report.matched.find((m) => "item" in m.target && m.target.item === "support-1")?.note,
    ).toBe('follows named set "holes.mount"')
  })
})
