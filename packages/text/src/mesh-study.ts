import {
  type MeshStudy,
  type MeshStudyQuantity,
  type MeshStudyQuantityName,
  formatCount,
  formatFactor,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"

/*
 * The words of a mesh-independence study (study.converge), the one formatter the app, MCP, the
 * CLI and the report share. The GCI is "an error band on this number from the mesh", never a
 * percentage error of the peak (docs/RESULTS-METHOD.md, "Mesh independence").
 */

/** What the three values showed, as `meshStudyOf` (packages/study gci.ts) classified them. */
export type MeshStudyFinding =
  | { readonly kind: "independent"; readonly changes: readonly [number, number] }
  | { readonly kind: "oscillating"; readonly spread: number }
  | { readonly kind: "diverging" }
  | { readonly kind: "slow"; readonly order: number; readonly formal: number }
  | { readonly kind: "fast"; readonly order: number | null }
  | {
      readonly kind: "band"
      readonly interval: readonly [number, number]
      readonly gci: number
      readonly order: number
    }

const NAME: Readonly<Record<MeshStudyQuantityName, string>> = {
  vonMises: "peak stress",
  safetyFactor: "safety factor",
  displacement: "largest displacement",
  plasticStrain: "peak plastic strain",
}

const valueText = (quantity: MeshStudyQuantityName, v: number): string =>
  quantity === "safetyFactor"
    ? formatFactor(v)
    : quantity === "displacement"
      ? formatNumber(v, 3)
      : quantity === "plasticStrain"
        ? formatNumber(v * 100, 3)
        : formatNumber(v)

const UNIT: Readonly<Record<MeshStudyQuantityName, string>> = {
  vonMises: " MPa",
  safetyFactor: "",
  displacement: " mm",
  plasticStrain: "%",
}

/** "118, 141, 172 MPa": the values from the coarsest mesh to the finest. */
export const meshValuesText = (
  quantity: MeshStudyQuantityName,
  fineFirst: readonly number[],
): string =>
  `${fineFirst
    .toReversed()
    .map((v) => valueText(quantity, v))
    .join(", ")}${UNIT[quantity]}`

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** The GCI and order in a band's brackets: "GCI 3.1%, order 1.9". */
const orderText = (order: number): string => formatNumber(order, 2)

/** "Safety factor 2.3, within 2.2 to 2.4 from the mesh": the band on its own. */
const meshBandText = (
  quantity: MeshStudyQuantityName,
  value: number,
  interval: readonly [number, number],
): string =>
  `${capital(NAME[quantity])} ${valueText(quantity, value)}${UNIT[quantity]}, within ${valueText(quantity, interval[0])} to ${valueText(quantity, interval[1])}${UNIT[quantity]} from the mesh`

/** One quantity's finding in plain words, with its three values. */
export const meshQuantityMessage = (
  quantity: MeshStudyQuantityName,
  fineFirst: readonly [number, number, number],
  finding: MeshStudyFinding,
): string => {
  const name = NAME[quantity]
  const values = meshValuesText(quantity, fineFirst)
  const [fine, medium, coarse] = fineFirst
  switch (finding.kind) {
    case "independent":
      return `Mesh independent: the ${name} changed by ${formatPercent(finding.changes[1] * 100)} and ${formatPercent(finding.changes[0] * 100)} across three meshes (${values}), within the noise of re-meshing.`
    case "oscillating":
      return `The ${name} went ${medium > coarse ? "up then down" : "down then up"} across the three meshes (${values}). Its change is not steady, so no error band can be given. The spread is ${formatPercent(finding.spread * 100)}.`
    case "diverging":
      return `The ${name} keeps ${fine > medium ? "rising" : "falling"} as the mesh gets finer (${values}): it has no mesh-independent value here.`
    case "slow":
      return `The ${name} is settling, but more slowly than these elements should (order ${orderText(finding.order)}, expected ${formatNumber(finding.formal)}). The meshes are not yet fine enough for an error band (${values}).`
    case "fast":
      return `The ${name} changed faster than these elements can converge${finding.order === null ? "" : ` (order ${orderText(finding.order)})`}: the changes are mostly re-meshing noise, so no error band can be given (${values}).`
    case "band":
      return `${meshBandText(quantity, fine, finding.interval)} (GCI ${formatPercent(finding.gci * 100)}, order ${orderText(finding.order)}).`
  }
}

/** Why a quantity has no three values. */
export const meshUnavailableMessage = (quantity: MeshStudyQuantityName, why: string): string =>
  `The ${NAME[quantity]} has no mesh study: ${why}`

/** The quantity the verdict is judged on: the safety factor, else the peak stress. */
export const leadQuantity = (study: MeshStudy): MeshStudyQuantity | undefined =>
  study.quantities.find((q) => q.quantity === "safetyFactor" && q.status !== "unavailable") ??
  study.quantities.find((q) => q.quantity === "vonMises")

/**
 * The verdict's band in one clause, for the verdict detail: "Safety factor 2.3, within 2.2 to 2.4
 * from the mesh (three meshes, order 1.9)." Null unless the lead quantity has a band.
 */
export const meshBandSentence = (study: MeshStudy): string | null => {
  const lead = leadQuantity(study)
  if (lead === undefined || lead.status !== "band") return null
  return `${meshBandText(lead.quantity, lead.values[0], lead.interval)} (three meshes, order ${orderText(lead.order)}).`
}

/**
 * The study in a few sentences: the lead quantity, the displacement when it was converged, and
 * any excluded region that settled although it was excluded.
 */
export const formatMeshStudy = (study: MeshStudy): string => {
  // No number at all: the reason is the whole answer, not repeated once per quantity.
  if (study.quantities.every((q) => q.status === "unavailable") && study.reason !== null)
    return study.reason
  if (study.quantities.length === 0) return "No mesh study could be made."
  const lead = leadQuantity(study)
  const displacement = study.quantities.find((q) => q.quantity === "displacement")
  const settled = study.excluded.filter((e) => e.status === "band" || e.status === "independent")
  return [
    ...(study.reason === null ? [] : [study.reason]),
    ...(lead === undefined ? [] : [lead.message]),
    ...(displacement === undefined ? [] : [displacement.message]),
    ...settled.map((e) => e.message),
  ].join(" ")
}

/** A mesh study as a table: its header and one row per mesh, finest first. */
export interface MeshStudyTable {
  readonly columns: readonly string[]
  readonly rows: readonly (readonly string[])[]
}

const COLUMN: Readonly<Record<MeshStudyQuantityName, string>> = {
  vonMises: "Peak stress (MPa)",
  safetyFactor: "Safety factor",
  displacement: "Largest displacement (mm)",
  plasticStrain: "Peak plastic strain (%)",
}

/**
 * The meshes as a table, finest first, with each quantity's value on each: the verdict's mesh is
 * "fine" in a coarser study and "verdict mesh" (the coarsest) in a finer one. No rows when no
 * study could be made.
 */
export const meshStudyTable = (study: MeshStudy): MeshStudyTable => {
  const names =
    study.direction === "coarser"
      ? ["Fine (verdict mesh)", "Medium", "Coarse"]
      : ["Finest", "Finer", "Verdict mesh"]
  const shown = study.quantities.filter((q) => q.values.length === study.meshes.length)
  return {
    columns: ["Mesh", "Effective size", "Elements", ...shown.map((q) => COLUMN[q.quantity])],
    rows: study.meshes.map((m, i) => [
      names[i] ?? `Mesh ${i + 1}`,
      `${formatNumber(m.h, 3)} mm`,
      formatCount(m.elements),
      ...shown.map((q) => valueText(q.quantity, q.values[i] ?? 0)),
    ]),
  }
}
