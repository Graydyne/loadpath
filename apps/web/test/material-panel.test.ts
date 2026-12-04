import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { materialLibrary } from "@loadpath/contracts"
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
})
