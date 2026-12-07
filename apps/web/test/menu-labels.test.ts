import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { COMMAND_SPECS } from "../src/lib/commands"

// Audit #13: menus mixed Title Case ("Save Study", "Show Mesh", "Clear Probes") with sentence case
// ("Open STEP", "Keyboard shortcuts"). DESIGN.md Copy: sentence case. SolidWorks' own names keep
// their case, because FEA users look for them by that name (DESIGN.md "Keep SolidWorks names").

/** Names that keep their capitals: SolidWorks terms, products and people. */
const PROPER = [
  "ParaView",
  "Fixed Geometry",
  "Roller/Slider",
  "Fixed Hinge",
  "Bearing Load",
  "Remote Load",
  "External Loads Advisor",
  "External Loads",
  "Fixtures Advisor",
  "Factor of Safety",
  "Apply/Edit Material",
  "Apply Mesh Control",
  "Mesh Control",
  "SolidCraft",
  "SolidWorks",
  "Loadpath",
  "Claude",
]

/** The first word after the first that is capitalised without being a proper name, or null. */
export function titleCaseIn(label: string): string | null {
  let rest = label
  for (const p of PROPER) rest = rest.replaceAll(p, "proper")
  const words = rest.split(/[\s/]+/).filter(Boolean)
  for (const w of words.slice(1)) {
    const word = w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")
    // Acronyms (STEP, AI, PDF) and single capitals (X, Y, Z) are not title case.
    if (/^\p{Lu}\p{Ll}/u.test(word)) return word
  }
  return null
}

const src = fileURLToPath(new URL("../src", import.meta.url))
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  )
/** Every `label: "…"` written in a menu-building module. */
const MENU_SOURCES = [
  "lib/tree-model.ts",
  "components/shell/TitleBar.tsx",
  "components/common/UnitInput.tsx",
  "components/viewport/ViewToolbar.tsx",
].map((f) => join(src, f))

describe("titleCaseIn", () => {
  it("catches a planted Title Case label", () => {
    expect(titleCaseIn("Save Study")).toBe("Study")
    expect(titleCaseIn("Show Mesh")).toBe("Mesh")
  })
  it("passes sentence case, acronyms and SolidWorks names", () => {
    expect(titleCaseIn("Open STEP")).toBeNull()
    expect(titleCaseIn("Keyboard shortcuts")).toBeNull()
    expect(titleCaseIn("Fixed Geometry…")).toBeNull()
    expect(titleCaseIn("Apply Mesh Control…")).toBeNull()
    expect(titleCaseIn("Factor of Safety")).toBeNull()
  })
})

describe("menu labels", () => {
  it("are sentence case in the command registry", () => {
    const bad = COMMAND_SPECS.flatMap((c) => (titleCaseIn(c.label) ? [`${c.id}: ${c.label}`] : []))
    expect(bad).toEqual([])
  })
  it("are sentence case where menus are built by hand", () => {
    expect(MENU_SOURCES.every((f) => files(src).includes(f))).toBe(true)
    const bad = MENU_SOURCES.flatMap((f) =>
      [...readFileSync(f, "utf8").matchAll(/\blabel: ["`]([^"`$]+)["`]/g)].flatMap((m) =>
        m[1] && titleCaseIn(m[1]) ? [`${f.slice(src.length + 1)}: ${m[1]}`] : [],
      ),
    )
    expect(bad).toEqual([])
  })
})
