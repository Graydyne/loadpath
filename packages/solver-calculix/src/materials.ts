import { num } from "./cards.ts"
import type { Material, MaterialCards, SolverMaterials } from "./types.ts"

/*
 * What each element is made of, from the request to the deck. One material writes the deck it
 * always has (`MAT` on `EALL`), so a single-material run does not move by a byte; more write a
 * material, an element set and a section each.
 */

/** Every material the request names, in table order. */
export const materialTable = (materials: SolverMaterials): readonly [Material, ...Material[]] =>
  "all" in materials ? [materials.all] : materials.table

/** The density of element `e`'s material, tonne/mm³. */
export const densityOf = (materials: SolverMaterials): ((e: number) => number) => {
  if ("all" in materials) {
    const { density } = materials.all
    return () => density
  }
  const densities = materials.table.map((m) => m.density)
  return (e) => densities[materials.ofElement[e] ?? 0] ?? 0
}

/** No cards beyond the elastic ones: a static deck without temperatures. */
const ELASTIC_ONLY: MaterialCards = {
  conductivity: false,
  specificHeat: false,
  expansionZero: null,
}

const materialCards = (out: string[], name: string, m: Material, cards: MaterialCards): void => {
  out.push(`*MATERIAL, NAME=${name}`, "*ELASTIC", `${num(m.E)}, ${num(m.nu)}`)
  // Isotropic hardening (ccx's default for *PLASTIC): true stress, true plastic strain per line.
  if (m.plastic !== undefined) {
    out.push("*PLASTIC")
    for (const p of m.plastic) out.push(`${num(p.stress)}, ${num(p.strain)}`)
  }
  out.push("*DENSITY", num(m.density))
  if (cards.conductivity) out.push("*CONDUCTIVITY", num(m.conductivity ?? NaN))
  if (cards.specificHeat) out.push("*SPECIFIC HEAT", num(m.specificHeat ?? NaN))
  if (cards.expansionZero !== null)
    out.push(`*EXPANSION, ZERO=${num(cards.expansionZero)}`, num(m.expansion ?? NaN))
}

/** Which of `cards` a material lacks a value for, by its card name: a request's validation. */
export const missingCards = (materials: SolverMaterials, cards: MaterialCards): string[] => {
  const missing = new Set<string>()
  for (const m of materialTable(materials)) {
    if (cards.conductivity && !((m.conductivity ?? 0) > 0)) missing.add("conductivity")
    if (cards.specificHeat && !((m.specificHeat ?? 0) > 0)) missing.add("specific heat")
    if (cards.expansionZero !== null && !Number.isFinite(m.expansion ?? NaN))
      missing.add("expansion coefficient")
  }
  return [...missing]
}

/** Whether any element is made of a material with a plastic curve. */
export const hasPlastic = (materials: SolverMaterials): boolean =>
  materialTable(materials).some((m) => m.plastic !== undefined)

/** Why a curve is not one ccx hardens along (first point at 0, rising strain, no softening), or null. */
const curveProblem = (curve: NonNullable<Material["plastic"]>): string | null => {
  if (curve[0].strain !== 0) return "its first point is not at zero plastic strain"
  for (const [i, p] of curve.entries()) {
    if (!(Number.isFinite(p.stress) && p.stress > 0 && Number.isFinite(p.strain)))
      return "a point is not a positive stress and a finite strain"
    const before = curve[i - 1]
    if (before !== undefined && !(p.strain > before.strain && p.stress >= before.stress))
      return "its strains do not rise, or its stress falls"
  }
  return null
}

/** Appends the material, element set and section cards for `materials`. */
export const writeMaterials = (
  out: string[],
  materials: SolverMaterials,
  cards: MaterialCards = ELASTIC_ONLY,
): void => {
  if ("all" in materials) {
    materialCards(out, "MAT", materials.all, cards)
    out.push("*SOLID SECTION, ELSET=EALL, MATERIAL=MAT")
    return
  }
  const sets = materials.table.map((): number[] => [])
  materials.ofElement.forEach((m, e) => sets[m]?.push(e + 1))
  materials.table.forEach((m, i) => {
    const ids = sets[i] ?? []
    if (ids.length === 0) return
    out.push(`*ELSET, ELSET=EM${i + 1}`)
    for (let k = 0; k < ids.length; k += 10) out.push(ids.slice(k, k + 10).join(", "))
    materialCards(out, `M${i + 1}`, m, cards)
    out.push(`*SOLID SECTION, ELSET=EM${i + 1}, MATERIAL=M${i + 1}`)
  })
}

/** Why `materials` does not fit a mesh of `elementCount` elements, or null when it does. */
export const materialsProblem = (
  materials: SolverMaterials,
  elementCount: number,
): string | null => {
  for (const m of materialTable(materials)) {
    if (!(m.E > 0) || !(m.nu > -1 && m.nu < 0.5) || !(m.density >= 0))
      return `Material values are out of range (E ${m.E} MPa, ν ${m.nu}, density ${m.density} t/mm³).`
    const curve = m.plastic === undefined ? null : curveProblem(m.plastic)
    if (curve !== null) return `A material's plastic curve cannot be solved: ${curve}.`
  }
  if ("all" in materials) return null
  if (materials.ofElement.length !== elementCount)
    return `The element materials list ${materials.ofElement.length} elements for a mesh of ${elementCount}.`
  if (materials.ofElement.some((m) => m >= materials.table.length))
    return "An element names a material past the end of the material table."
  return null
}
