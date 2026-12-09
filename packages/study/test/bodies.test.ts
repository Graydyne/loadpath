import { BodyIdSchema } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  bodyMaterials,
  bodyWords,
  checkStudy,
  intentOf,
  loadedGeometry,
  parseStudy,
  queryGeometry,
  serializeStudy,
} from "../src"
import { bracket, twoBlocks } from "./fixtures"
import { apply, applyAll, expectFailure, tryApply, withGeometry } from "./helpers"

/*
 * Bodies and their materials (assemblies spec 01) at the study's boundary: commands in, checks,
 * words and the saved file out.
 */

const blocks = (overlap = false) => withGeometry(twoBlocks(overlap ? { meet: "overlap" } : {}))

const geometryOf = (study: ReturnType<typeof blocks>) => {
  const g = loadedGeometry(study)
  if (g === null) throw new Error("no geometry")
  return g
}

const materialNames = (study: ReturnType<typeof blocks>) =>
  bodyMaterials(study, geometryOf(study)).map(
    ({ body, material }) => `${body.handle} ${material?.properties.name ?? "none"}`,
  )

const codes = (study: ReturnType<typeof blocks>) => checkStudy(study).map((p) => p.code)

describe("body words", () => {
  it("say a CAD name, else the body's size among the others, never a handle or tag", () => {
    const g = geometryOf(blocks())
    expect(bodyWords(g, BodyIdSchema.make("b1"))).toBe("the steel block")
    expect(bodyWords(g, BodyIdSchema.make("b2"))).toBe("the larger body")
  })

  it("call a single body the part", () => {
    const g = geometryOf(withGeometry(bracket()))
    expect(bodyWords(g, BodyIdSchema.make("b1"))).toBe("the part")
  })
})

describe("material.assign with a target", () => {
  it("gives one body its own material and leaves the default for the others", () => {
    const study = applyAll(blocks(), [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "material.assign", material: "steel-a36", target: "body1" },
    ])
    expect(materialNames(study)).toEqual(["body2 Aluminium 6061-T6", "body1 Steel ASTM A36"])
    expect(study.history.at(-1)?.sentence).toBe("Set the steel block to Steel ASTM A36")
  })

  it("moves a body from one material to another", () => {
    const study = applyAll(blocks(), [
      { cmd: "material.assign", material: "steel-a36", target: { names: ["body1", "body2"] } },
      { cmd: "material.assign", material: "al-6061-t6", target: "body2" },
    ])
    expect(materialNames(study)).toEqual(["body2 Aluminium 6061-T6", "body1 Steel ASTM A36"])
    expect(study.materials.bodies).toHaveLength(2)
  })

  it("refuses part of a body, and says which body and how to name it whole", () => {
    const e = expectFailure(
      tryApply(blocks(), { cmd: "material.assign", material: "steel-a36", target: "a1" }),
    )
    expect(e.message).toContain("part of the steel block")
    expect(e.fix).toContain('"body1"')
  })
})

describe("checks on bodies", () => {
  it("name a body left without a material in words, with the command that fixes it", () => {
    const study = apply(blocks(), {
      cmd: "material.assign",
      material: "steel-a36",
      target: "body1",
    }).study
    const missing = checkStudy(study).filter((p) => p.code === "NoBodyMaterial")
    expect(missing.map((p) => p.message)).toEqual(["The larger body has no material."])
    expect(missing[0]?.command).toMatchObject({ cmd: "material.assign", target: "body2" })
    expect(codes(study)).not.toContain("NoMaterial")
  })

  it("refuse bodies that overlap instead of fusing them", () => {
    const study = apply(blocks(true), { cmd: "material.assign", material: "steel-a36" }).study
    const overlap = checkStudy(study).find((p) => p.code === "BodiesOverlap")
    expect(overlap?.severity).toBe("error")
    expect(overlap?.message).toBe(
      "The steel block and the larger body share 12.5 mm³: the CAD has two parts in one place, and Loadpath does not fuse them.",
    )
  })

  it("refuse a load on the face two bodies share", () => {
    const study = applyAll(blocks(), [
      { cmd: "material.assign", material: "steel-a36" },
      { cmd: "load.add", kind: "force", target: "s1", value: "100 N", direction: "+X" },
    ])
    expect(codes(study)).toContain("LoadOnInterface")
  })

  it("never put a face id or a body tag in a problem's words", () => {
    const study = applyAll(blocks(true), [
      { cmd: "material.assign", material: "steel-a36", target: "body1" },
      { cmd: "load.add", kind: "force", target: "b6", value: "100 N", direction: "+X" },
    ])
    for (const p of checkStudy(study)) expect(p.message).not.toMatch(/\b[abfs][0-9]+\b/)
  })
})

describe("words and files", () => {
  it("restate each body's material in the intent", () => {
    const study = applyAll(blocks(), [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "material.assign", material: "steel-a36", target: "body1" },
    ])
    const line = intentOf(study).find((l) => l.topic === "material")
    expect(line?.sentence).toMatch(
      /^Materials: the larger body Aluminium 6061-T6, .*; the steel block Steel ASTM A36, /,
    )
  })

  it("save and reopen each body's material", () => {
    const study = applyAll(blocks(), [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "material.assign", material: "steel-a36", target: "body1" },
    ])
    const opened = Result.getOrThrow(parseStudy(serializeStudy(study)))
    expect(materialNames(withGeometry(twoBlocks(), opened))).toEqual(materialNames(study))
  })

  it("list an assembly's bodies by handle in an untargeted geometry query", () => {
    const study = blocks()
    const result = Result.getOrThrow(
      queryGeometry(undefined, { geometry: geometryOf(study), selections: [] }),
    )
    expect(
      result.matches.filter((m) => m.kind === "body").map((m) => `${m.name} ${m.words}`),
    ).toEqual(["body2 the larger body", "body1 the steel block"])
  })
})
