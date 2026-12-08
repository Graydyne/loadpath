import {
  MATERIAL_IDS,
  type MaterialsFound,
  MaterialsFoundSchema,
  materialLibrary,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * Picking a material without reading the whole library: material_search sends material.search,
 * whose criteria the session decodes at the contracts boundary, and each match names the id
 * material.assign takes. No part is needed: the library is the same for every study.
 */

let h: Harness
beforeAll(async () => {
  h = await connect({ agentName: "Claude" })
})
afterAll(() => h.close())

/** 100 ksi in MPa. */
const KSI_100 = 689.4757293168361

/** The ids a text reply lists, one per "- <id>: " line. */
const idsIn = (text: string): string[] =>
  [...text.matchAll(/^- ([a-z0-9-]+): /gm)].map((m) => m[1] ?? "")

const search = async (args: Record<string, unknown>): Promise<MaterialsFound> => {
  const reply = await h.call("material_search", { ...args, format: "json" })
  expect(reply.isError, reply.text).toBe(false)
  return Schema.decodeUnknownSync(MaterialsFoundSchema)(reply.structured)
}

describe("material_search", () => {
  it("finds by name, and each line gives an id material.assign takes", async () => {
    const reply = await h.call("material_search", { query: "6061" })
    expect(reply.isError).toBe(false)
    const ids = idsIn(reply.text)
    expect(ids).toContain("al-6061-t6")
    for (const id of ids) expect(MATERIAL_IDS).toContain(id)
    expect(reply.text).toMatch(new RegExp(`^${ids.length} of ${MATERIAL_IDS.length} library`))
    await h.call("geometry_import", { path: example("l-bracket") })
    const assigned = await h.call("study_apply", {
      commands: [{ cmd: "material.assign", material: ids[0] }],
    })
    expect(assigned.isError, assigned.text).toBe(false)
  })

  it("keeps only materials inside every range, in any unit", async () => {
    const found = await search({ yield: ">= 100 ksi", density: "< 5 g/cm^3" })
    expect(found.materials.length).toBeGreaterThan(0)
    for (const m of found.materials) {
      expect(m.yield).not.toBeNull()
      expect(m.yield ?? 0).toBeGreaterThanOrEqual(KSI_100)
      expect(m.density).toBeLessThan(5e-9)
    }
    // Every library material that meets both is there: the filter drops none it should keep.
    const expected = MATERIAL_IDS.filter((id) => {
      const m = materialLibrary[id]
      return m.yield !== null && m.yield >= KSI_100 && m.density < 5e-9
    })
    expect(found.materials.map((m) => m.id)).toEqual(expected)
  })

  it("narrows by family and name together", async () => {
    const found = await search({ family: "Stainless steel", query: "316" })
    expect(found.materials.length).toBeGreaterThan(0)
    for (const m of found.materials) {
      expect(m.family).toBe("Stainless steel")
      expect(m.name).toContain("316")
    }
  })

  it("never matches a yield range for a material with no yield point", async () => {
    const found = await search({ yield: "> 0 MPa" })
    const noYield = MATERIAL_IDS.filter((id) => materialLibrary[id].yield === null)
    expect(found.materials.map((m) => m.id)).not.toContain(noYield[0])
    expect(found.materials).toHaveLength(MATERIAL_IDS.length - noYield.length)
  })

  it("says what to change when nothing matches", async () => {
    const reply = await h.call("material_search", { yield: "> 50 GPa" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/^None of the \d+ library materials match/)
    expect(reply.text).toContain('"custom"')
  })

  it("refuses a range in the wrong unit, naming the field", async () => {
    const reply = await h.call("material_search", { yield: ">= 250 mm" })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("yield")
  })

  it("refuses a family the library does not have", async () => {
    const reply = await h.call("material_search", { family: "Unobtainium" })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("family")
  })
})
