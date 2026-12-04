import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { emptyStudy, itemsOf, parseStudy, serializeStudy } from "../src"
import { apply, expectFailure, tryApply, withGeometry } from "./helpers"

const corner = {
  cmd: "mesh.refine",
  around: { center: [60, 0, 0], radius: "5 mm" },
  size: "0.5 mm",
}

describe("mesh.refine around a ball", () => {
  it("adds a refinement with no target, and says where in the history", () => {
    const { study, created } = apply(withGeometry(), corner)
    expect(created).toEqual(["refine-1"])
    const [item] = itemsOf(study, "refine")
    expect(item?.target).toBeNull()
    expect(item?.command.by).toBe("around")
    expect(study.history.at(-1)?.sentence).toBe(
      "Added Mesh Control-1: mesh refinement 0.5 mm within 5 mm of (60, 0, 0)",
    )
  })

  it("survives a save and a load, with the command as it was written", () => {
    const study = apply(withGeometry(), corner).study
    const text = serializeStudy(study)
    expect(JSON.parse(text).items[0]).toMatchObject({
      kind: "refine",
      command: corner,
      target: null,
    })
    const parsed = parseStudy(text, "ball.loadpath.json")
    if (Result.isFailure(parsed)) throw new Error(parsed.failure.message)
    expect(serializeStudy(parsed.success)).toBe(text)
  })

  it("refuses a ball that reaches no body, naming where the part is", () => {
    const far = { ...corner, around: { center: [200, 0, 0], radius: "5 mm" } }
    const error = expectFailure(tryApply(withGeometry(), far))
    expect(error._tag).toBe("SelectorUnresolved")
    expect(error.fix).toContain("b1 spans [0, 0, 0] to [60, 40")
  })

  it("needs geometry, like every refinement", () => {
    expect(expectFailure(tryApply(emptyStudy, corner))._tag).toBe("NoGeometry")
  })
})
