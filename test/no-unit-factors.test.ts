import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// Every unit conversion goes through the units table in @loadpath/contracts (units.ts:
// `toUnit`, `convert`, `unitRatio`; length-units.ts for a STEP file's lengths). A factor typed
// in place (`E / 1000` for GPa, `* 25.4` for inches) is a second copy of the table that nothing
// checks: one slip and a report says 69 GPa where the study has 69 MPa. This scan refuses
// multiplying or dividing by a conversion factor in production source outside the units module.
//
// Two kinds of factor. The imperial and gravity ones (25.4, 4.448…, 6.894…, 9.81…) are never
// anything but a conversion, so any use is refused. The powers of ten (1000, 1e6, 1e-3 …) are
// also tolerances, byte counts and milliseconds, so they are refused only on a line that names a
// physical unit or quantity: a unit in a string (" GPa", " kN", " g/cm³"), or a name such as
// `kg`, `kN`, `.E`, `.density` or `.axial`. Durations in milliseconds are timer arithmetic, not
// physical quantities, and are not scanned.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
const THIS = "test/no-unit-factors.test.ts"

/** The units module: the one place conversion factors live. */
const UNITS_MODULE = new Set([
  "packages/contracts/src/units.ts",
  "packages/contracts/src/unit-table.ts",
  "packages/contracts/src/length-units.ts",
])

/**
 * Lines that use a factor for something other than a unit conversion, each with its reason. Keyed
 * by `file` and a piece of the line, so an entry can't excuse a new conversion elsewhere.
 */
const ALLOWED: readonly { readonly file: string; readonly line: string; readonly why: string }[] = [
  {
    file: "apps/server/src/pipeline/contact-checks.ts",
    line: "p.r.shearForce > 1e-6 * p.r.normalForce",
    why: "a relative threshold (shear below a millionth of the normal force is noise), not a conversion",
  },
]

const NUMBER_END = String.raw`(?![\w.])`
const NUMBER_START = String.raw`(?<![\w.])`

/** Factors that only ever convert units: inch, foot, pound-force, psi, gravity, pound. */
const ALWAYS =
  /(?:25\.4|304\.8|645\.16|0\.0254|0\.3048|4\.448\d*|4448\.\d+|6\.894\d*|6894\.\d+|0\.006894\d*|9\.81|9\.80665|9806\.65|0\.45359\d*|453\.59\d*|2\.2046\d*|27\.6799\d*)/
/** Powers of ten: conversions only on a line about a physical quantity. */
const DECIMAL = /(?:1e[+-]?(?:3|6|9|12)|1_?000(?:_?000)?(?:_?000)?|0\.001|0\.000001)/

const operand = (factor: RegExp): RegExp =>
  new RegExp(
    String.raw`[*/]\s*${NUMBER_START}${factor.source}${NUMBER_END}|${NUMBER_START}${factor.source}${NUMBER_END}\s*[*/]`,
  )
const ALWAYS_OP = operand(ALWAYS)
const DECIMAL_OP = operand(DECIMAL)

/** A physical unit written after a number in a string, or alone: "69 GPa", `${x} kN`, "g/cm³". */
const UNIT_IN_TEXT =
  /(?:[}\d]\s?|["'`])(?:GPa|MPa|kPa|Pa|ksi|psi|kN|MN|N|kgf?|lbf?|g|t|mm|cm|m|km|um|µm|in|ft|cm³|mm³|m³|mm²|cm²|m²|g\/cm³|g\/cm\^3|kg\/m³|kg\/m\^3|N·m|kN·m|N·mm|N\*m|kN\*m|km\/s|m\/s)(?![\w/^·*²³])/
/** A name that holds a physical quantity. */
const QUANTITY_NAME =
  /\b(?:kN|kg|grams|tonnes|gpa|GPa|mpa|cm3|mm3|metres|inches)\b|\.(?:E|density|axial|shear|bending|volume|yield|ultimate|normalForce|shearForce|force|mass)\b/

/** A constant named for a unit and set to a factor: `const G_CM3 = 1e9`, `const KSI = 6.89…`. */
const UNIT_CONSTANT = new RegExp(
  String.raw`\bconst\s+(?:\w+_PER_\w+|[A-Z]{1,4}_?(?:CM3|M3|IN3)|KSI|PSI|LBF?|INCH|FOOT|GPA|MPA|KN|KG)\s*=\s*${NUMBER_START}(?:${ALWAYS.source}|${DECIMAL.source})${NUMBER_END}`,
)

/** Each conversion factor in `src` outside the allowed lines, as "file:line: text". */
export const unitFactors = (file: string, src: string): string[] =>
  stripComments(src)
    .split("\n")
    .flatMap((line, i) => {
      const hit =
        ALWAYS_OP.test(line) ||
        UNIT_CONSTANT.test(line) ||
        (DECIMAL_OP.test(line) && (UNIT_IN_TEXT.test(line) || QUANTITY_NAME.test(line)))
      if (!hit) return []
      if (ALLOWED.some((a) => a.file === file && line.includes(a.line))) return []
      return [`${file}:${i + 1}: ${line.trim().slice(0, 140)}`]
    })

/** Production source: each app's and package's `src`, and packaging's. Tests are not scanned. */
const productionFiles = (): string[] =>
  ["apps", "packages"]
    .flatMap((parent) => walk(join(ROOT, parent)))
    .map((f) => relative(ROOT, f))
    .filter((f) => /^(?:apps|packages)\/[^/]+\/src\//.test(f))
    .concat(walk(join(ROOT, "packaging/src")).map((f) => relative(ROOT, f)))
    .filter((f) => CODE.test(f) && !/\.test\.|\/generated\//.test(f) && !UNITS_MODULE.has(f))

describe("unit conversions go through the units table", () => {
  it("finds a typed-in factor, and lets tolerances, timers and byte counts through", () => {
    expect(unitFactors("a.ts", "const gpa = m.E / 1000")).toHaveLength(1)
    expect(unitFactors("a.ts", "`${formatNumber(n / 1000, 3)} kN`")).toHaveLength(1)
    expect(unitFactors("a.ts", "const kg = volume * density * 1000")).toHaveLength(1)
    expect(unitFactors("a.ts", "const mm = inches * 25.4")).toHaveLength(1)
    expect(unitFactors("a.ts", "const PX_PER_MM = 96 / 25.4")).toHaveLength(1)
    expect(unitFactors("a.ts", "`${(r.density * 1e9).toFixed(2)} g/cm³`")).toHaveLength(1)
    expect(unitFactors("a.ts", "const G_PER_CM3 = 1e9")).toHaveLength(1)
    expect(unitFactors("a.ts", "const KSI = 6.894757293168361")).toHaveLength(1)
    expect(unitFactors("a.ts", "const PER_MM = 100")).toEqual([])
    expect(unitFactors("a.ts", "const MAX_PRESSURE_MPA = 1000")).toEqual([])
    expect(unitFactors("a.ts", "const tol = Math.max(1e-3 * diagonal, 1e-6)")).toEqual([])
    expect(unitFactors("a.ts", "`timed out after ${ms / 1000} s`")).toEqual([])
    expect(unitFactors("a.ts", "`${(bytes / 1e9).toFixed(1)} GB`")).toEqual([])
    expect(unitFactors("a.ts", "// E / 1000 gives GPa")).toEqual([])
    expect(unitFactors("a.ts", 'const value = "25.4 mm"')).toEqual([])
  })

  it("lets an allowed line through only in its own file", () => {
    const line = "x = p.r.shearForce > 1e-6 * p.r.normalForce"
    expect(unitFactors("apps/server/src/pipeline/contact-checks.ts", line)).toEqual([])
    expect(unitFactors("apps/server/src/other.ts", line)).toHaveLength(1)
  })

  it("has no allowed line left that the code no longer has", () => {
    const stale = ALLOWED.filter(
      (a) => !stripComments(readFileSync(join(ROOT, a.file), "utf8")).includes(a.line),
    )
    expect(stale.map((a) => `${a.file}: ${a.line}`)).toEqual([])
  })

  it("finds none in production source outside the units module", () => {
    const files = productionFiles().filter((f) => f !== THIS)
    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap((f) => unitFactors(f, readFileSync(join(ROOT, f), "utf8")))).toEqual([])
  })
})
