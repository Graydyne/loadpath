import {
  type FoundMaterial,
  type MaterialsFound,
  commandText,
  formatNumber,
  isMaterialId,
} from "@loadpath/contracts"

/*
 * material.search in words, for agents and terminals: one line per match with its id (what
 * material.assign takes) and the values a choice turns on, or what to change when none match.
 */

/** tonne/mm³ to g/cm³. */
const G_PER_CM3 = 1e9

const materialLine = (m: FoundMaterial): string => {
  const strength =
    m.yield === null
      ? "no yield point"
      : `yield ${formatNumber(m.yield)} MPa${m.yieldBasis === null ? "" : ` (${m.yieldBasis})`}`
  return `- ${m.id}: ${m.name}. ${strength}, ultimate ${formatNumber(m.ultimate)} MPa, E ${formatNumber(m.E / 1000)} GPa, density ${formatNumber(m.density * G_PER_CM3)} g/cm^3${m.printed ? ", 3D-printed" : ""}.`
}

/** How to assign a match, with the first one's id (one this build has, so the line is valid). */
const assignLine = (id: string | undefined): string =>
  id !== undefined && isMaterialId(id)
    ? `Assign one by its id: ${commandText({ cmd: "material.assign", material: id })}.`
    : "Assign one by its id with material.assign."

/** "2 of 72 library materials match:" then a line each, or what to try when none do. */
export const formatMaterialsFound = (found: MaterialsFound): string =>
  found.materials.length === 0
    ? `None of the ${found.librarySize} library materials match. Widen a range or drop a criterion, or assign a custom material: ${commandText({ cmd: "material.assign", custom: { name: "Delrin", E: "3.1 GPa", nu: 0.35, density: "1.41 g/cm^3" } })}.`
    : [
        `${found.materials.length} of ${found.librarySize} library materials match:`,
        ...found.materials.map(materialLine),
        assignLine(found.materials[0]?.id),
      ].join("\n")
