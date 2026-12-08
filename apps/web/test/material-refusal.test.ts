import { decodeCommand } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { materialRefusal } from "../src/lib/material-refusal"
import { partSizeWords } from "../src/lib/tree-model"
import type { StudySnapshot } from "../src/protocol"

/*
 * The material dialog says what material.assign would refuse as the person types (spec 51 M1 to
 * M3): the same rule and message, under the field that is wrong, with the corrected value.
 */

const draft = { name: "Aluminium", E: "69 GPa", nu: 0.33, density: "2.7 g/cm^3", yield: "276 MPa" }

describe("the custom material dialog's refusals", () => {
  it("says nothing of a material the command takes", () => {
    expect(materialRefusal(draft)).toBeNull()
  })

  it("names the density a command would refuse, with the reading that fits", () => {
    const custom = { ...draft, density: "2700 g/cm^3" }
    const refusal = materialRefusal(custom)
    expect(refusal).toMatchObject({ field: "density", suggestion: "2700 kg/m^3" })
    const refused = decodeCommand({ cmd: "material.assign", custom })
    if (Result.isSuccess(refused)) throw new Error("the command took it")
    expect(refused.failure.message).toContain(refusal?.say)
  })

  it("names the modulus a command would refuse", () => {
    expect(materialRefusal({ ...draft, E: "69e9 MPa" })?.field).toBe("E")
  })

  it("waits for fields that do not parse yet", () => {
    expect(materialRefusal({ ...draft, density: "2700 g/c" })).toBeNull()
  })
})

const loaded = (over: object) =>
  ({
    status: "loaded",
    bbox: { min: [0, 0, 0], max: [180, 0, 0] },
    ...over,
  }) as unknown as StudySnapshot["geometry"]

describe("the part's size in the tree", () => {
  it("gives the size and the unit the file declares", () => {
    expect(partSizeWords(loaded({ declaredUnit: "mm" }))).toBe("180 mm across, file in mm")
    expect(partSizeWords(loaded({ declaredUnit: "m", readAs: "mm" }))).toBe(
      "180 mm across, file in m, read as mm",
    )
    expect(partSizeWords(loaded({ declaredUnit: null }))).toBe("180 mm across, file names no unit")
    expect(partSizeWords({ status: "none" })).toBeNull()
  })
})
