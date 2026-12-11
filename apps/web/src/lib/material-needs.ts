import {
  type CitedProperty,
  type LibraryMaterial,
  formatNumber,
  type MaterialProperties,
} from "@loadpath/contracts"
import { ANALYSIS_KIND, type MaterialNeed, THERMAL_RULES } from "@loadpath/study"
import type { StudySnapshot } from "../protocol"
import type { QuantityKind } from "./quantity"

/*
 * The thermal properties the material panel shows: only those the study's type reads (study's
 * THERMAL_RULES, as its NoConductivity, NoExpansion and NoSpecificHeat checks read them), each
 * with its unit, its custom-material field and, for a library material, where its value comes
 * from.
 */

/** The properties this study reads from its material, as study's `materialNeeds` works them out. */
export function materialNeedsOf(snap: Pick<StudySnapshot, "analysis" | "items">): MaterialNeed[] {
  const type = snap.analysis.type
  const rules = THERMAL_RULES[type]
  const uses = ANALYSIS_KIND[type].items
  const active = snap.items.filter((i) => !i.suppressed)
  const needs = new Set<MaterialNeed>(rules.needs)
  if (uses.thermal !== "ignored" && active.some((i) => i.kind === "thermal"))
    for (const n of rules.withHeat) needs.add(n)
  // A uniform temperature in a study that solves loads expands the part.
  if (uses.load !== "ignored" && active.some((i) => i.kind === "load" && i.type === "temperature"))
    needs.add("expansion")
  // In the panel's order: conductivity, specific heat, expansion.
  return (["conductivity", "specificHeat", "expansion"] as const).filter((n) => needs.has(n))
}

export interface NeedRow {
  readonly label: string
  /** The library value, its unit shown: "167 W/(m·K)"; "unknown" when the library has none. */
  readonly of: (m: Partial<MaterialProperties>) => string
  readonly cited: CitedProperty
  /** What it is and what is typical, for the custom field's tooltip. */
  readonly help: string
  /** The custom material's field: the material.assign key, its quantity and where it starts. */
  readonly field: {
    readonly key: "conductivity" | "specificHeat" | "expansion"
    readonly quantity: QuantityKind
    readonly start: string
  }
}

const shown = (v: number | null | undefined, unit: string, sig = 3): string =>
  v === null || v === undefined ? "unknown" : `${formatNumber(v, sig)} ${unit}`

/** A stored value in the unit shown, or null when there is none. */
const scaled = (v: number | null | undefined, k: number): number | null =>
  v === null || v === undefined ? null : v * k

export const NEED_ROW: { readonly [N in MaterialNeed]: NeedRow } = {
  conductivity: {
    label: "Thermal conductivity",
    of: (m) => shown(m.thermalConductivity, "W/(m·K)"),
    cited: "thermalConductivity",
    help: "How easily heat flows through it: aluminium about 170, steel about 50 W/(m·K).",
    field: {
      key: "conductivity",
      quantity: { dimension: "thermalConductivity", sign: "positive" },
      start: "167 W/(m*K)",
    },
  },
  // Stored as mJ/(t·K): one J/(kg·K) is a million of them.
  specificHeat: {
    label: "Specific heat",
    of: (m) => shown(scaled(m.specificHeat, 1e-6), "J/(kg·K)"),
    cited: "specificHeat",
    help: "Heat to warm a kilogram by one kelvin: aluminium about 900, steel about 480 J/(kg·K).",
    field: {
      key: "specificHeat",
      quantity: { dimension: "specificHeat", sign: "positive" },
      start: "896 J/(kg*K)",
    },
  },
  expansion: {
    label: "Thermal expansion",
    of: (m) => shown(scaled(m.thermalExpansion, 1e6), "µm/(m·K)"),
    cited: "thermalExpansion",
    help: "How much it grows per kelvin: aluminium about 23, steel about 12 µm/(m·K).",
    field: {
      key: "expansion",
      quantity: { dimension: "thermalExpansion", sign: "positive" },
      start: "23.6 um/m/K",
    },
  },
}

/** Where a library value comes from, for its row's hover: "MIL-HDBK-5J (2003), Table 3.6.2.0(b)". */
export const citationText = (m: LibraryMaterial, property: CitedProperty): string => {
  const c = m.citations[property]
  return c.source === null ? c.at : `${c.source.short}, ${c.at}`
}
