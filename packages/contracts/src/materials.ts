import { Result } from "effect"
import type { Megapascals, TonnesPerCubicMillimetre } from "./units"
import { parseQuantity } from "./units"

/** Linear elastic, isotropic material in internal units. */
export interface MaterialProperties {
  readonly name: string
  readonly E: Megapascals
  readonly nu: number
  readonly density: TonnesPerCubicMillimetre
  /** Tensile yield strength (for plastics: tensile strength at yield). Null if unknown. */
  readonly yield: Megapascals | null
  /**
   * True for additively manufactured plastics. Printed parts are weaker across layers than the
   * isotropic values below suggest, so verdicts must say the result is optimistic.
   */
  readonly printed: boolean
}

export interface LibraryMaterial extends MaterialProperties {
  readonly id: MaterialId
  readonly source: string
}

interface Row {
  readonly name: string
  readonly E: string
  readonly nu: number
  readonly density: string
  readonly yield: string
  readonly printed: boolean
  readonly source: string
}

const ROWS = {
  "al-6061-t6": {
    name: "Aluminium 6061-T6",
    E: "68.9 GPa",
    nu: 0.33,
    density: "2.70 g/cm^3",
    yield: "276 MPa",
    printed: false,
    source: "ASM Aerospace Specification Metals datasheet, 6061-T6 (typical, room temperature).",
  },
  "al-7075-t6": {
    name: "Aluminium 7075-T6",
    E: "71.7 GPa",
    nu: 0.33,
    density: "2.81 g/cm^3",
    yield: "503 MPa",
    printed: false,
    source: "ASM Aerospace Specification Metals datasheet, 7075-T6 (typical, room temperature).",
  },
  "steel-1018": {
    name: "Steel AISI 1018 (cold drawn)",
    E: "205 GPa",
    nu: 0.29,
    density: "7.87 g/cm^3",
    yield: "370 MPa",
    printed: false,
    source: "MatWeb / AZoM, AISI 1018 cold drawn (typical).",
  },
  "steel-a36": {
    name: "Steel ASTM A36",
    E: "200 GPa",
    nu: 0.26,
    density: "7.85 g/cm^3",
    yield: "250 MPa",
    printed: false,
    source: "ASTM A36 minimum yield; modulus and density typical (MatWeb).",
  },
  "stainless-304": {
    name: "Stainless steel 304 (annealed)",
    E: "193 GPa",
    nu: 0.29,
    density: "8.00 g/cm^3",
    yield: "215 MPa",
    printed: false,
    source: "ASM / AK Steel 304 annealed datasheet (typical).",
  },
  "ti-6al-4v": {
    name: "Titanium Ti-6Al-4V (grade 5, annealed)",
    E: "113.8 GPa",
    nu: 0.342,
    density: "4.43 g/cm^3",
    yield: "880 MPa",
    printed: false,
    source: "ASM Aerospace Specification Metals datasheet, Ti-6Al-4V annealed (typical).",
  },
  abs: {
    name: "ABS (FDM printed)",
    E: "2.2 GPa",
    nu: 0.35,
    density: "1.04 g/cm^3",
    yield: "40 MPa",
    printed: true,
    source:
      "Typical FDM filament datasheets, in-plane (XY) printed specimens; strength across layers (Z) can be 50% lower.",
  },
  pla: {
    name: "PLA (FDM printed)",
    E: "3.5 GPa",
    nu: 0.36,
    density: "1.24 g/cm^3",
    yield: "50 MPa",
    printed: true,
    source:
      "Typical FDM filament datasheets (e.g. Prusament PLA), in-plane (XY) printed specimens; strength across layers (Z) can be 50% lower.",
  },
  petg: {
    name: "PETG (FDM printed)",
    E: "2.1 GPa",
    nu: 0.38,
    density: "1.27 g/cm^3",
    yield: "45 MPa",
    printed: true,
    source:
      "Typical FDM filament datasheets (e.g. Prusament PETG), in-plane (XY) printed specimens; strength across layers (Z) can be 50% lower.",
  },
  "nylon-pa12": {
    name: "Nylon PA12 (SLS/MJF printed)",
    E: "1.7 GPa",
    nu: 0.39,
    density: "1.01 g/cm^3",
    yield: "48 MPa",
    printed: true,
    source:
      "Typical PA12 powder-bed datasheets (e.g. HP MJF PA12, EOS PA2200), XY orientation; Z orientation is weaker.",
  },
} as const satisfies Record<string, Row>

export type MaterialId = keyof typeof ROWS
export const MATERIAL_IDS = Object.keys(ROWS) as readonly MaterialId[] as readonly [
  MaterialId,
  ...MaterialId[],
]

const mustParse = <A>(r: Result.Result<A, unknown>, what: string): A =>
  Result.getOrElse(r, () => {
    throw new Error(`Material table entry is malformed: ${what}`)
  })

const build = (id: MaterialId, row: Row): LibraryMaterial => ({
  id,
  name: row.name,
  E: mustParse(parseQuantity(row.E, "pressure", "positive"), `${id}.E`).value,
  nu: row.nu,
  density: mustParse(parseQuantity(row.density, "density", "positive"), `${id}.density`).value,
  yield: mustParse(parseQuantity(row.yield, "pressure", "positive"), `${id}.yield`).value,
  printed: row.printed,
  source: row.source,
})

/** The built-in material library, keyed by id. Values in internal units (MPa, t/mm³). */
export const materialLibrary: Readonly<Record<MaterialId, LibraryMaterial>> = Object.fromEntries(
  MATERIAL_IDS.map((id) => [id, build(id, ROWS[id])]),
) as Record<MaterialId, LibraryMaterial>

export const isMaterialId = (s: string): s is MaterialId => s in ROWS
