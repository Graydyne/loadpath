import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MATERIAL_FAMILIES, MATERIAL_IDS, materialLibrary } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { MaterialPanel } from "../src/components/inspector/MaterialPanel"
import { snapshotFixture, studyMaterial } from "../src/gallery/fixtures"

// A library yield is either a design minimum or a typical value; the panel says which it shows.
describe("MaterialPanel", () => {
  const html = (id: "al-6061-t6" | "pla") =>
    renderToStaticMarkup(
      createElement(MaterialPanel, {
        snap: snapshotFixture({ material: studyMaterial(id, materialLibrary[id]) }),
      }),
    )
  it("names the basis of the yield it shows", () => {
    const basis = (id: "al-6061-t6" | "pla") => materialLibrary[id].yieldBasis
    const words = { minimum: "design minimum", typical: "typical" } as const
    for (const id of ["al-6061-t6", "pla"] as const) {
      const b = basis(id)
      if (b !== null) expect(html(id)).toContain(`MPa, ${words[b]}`)
    }
    expect(basis("al-6061-t6")).toBe("minimum")
  })

  it("lists every library material under its family, in the picker's family order", () => {
    const page = html("al-6061-t6")
    const at = MATERIAL_FAMILIES.map((f) => page.indexOf(`>${f}<`))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect(at).toEqual(at.toSorted((a, b) => a - b))
    for (const id of MATERIAL_IDS) expect(page, id).toContain(escape(materialLibrary[id].name))
  })

  it("never shows the trade names a material is searched by", () => {
    expect(materialLibrary["nickel-718"].aliases).toContain("Inconel 718")
    expect(html("al-6061-t6")).not.toMatch(/inconel/i)
  })
})

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
