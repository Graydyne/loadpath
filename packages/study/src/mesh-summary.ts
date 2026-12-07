import {
  type MeshQualitySummary,
  type MeshSummary,
  POOR_ELEMENT_QUALITY,
  formatCount,
  formatNumber,
  formatPercent,
  plural,
} from "@loadpath/contracts"

const ELEMENTS = { one: "element", other: "elements" } as const

const listed = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`

/**
 * A mesh's summary with its verdict line: how many elements of what size, how many are poor, and
 * which fixtures and loads (by their labels) have poor elements where they act.
 */
export const meshSummary = (mesh: {
  readonly elements: number
  readonly nodes: number
  readonly size: number
  readonly quality: Omit<MeshQualitySummary, "poorOnSetup">
  /** Each fixture or load with poor elements on its faces, and how many. */
  readonly poorUnder: readonly { readonly label: string; readonly poor: number }[]
}): MeshSummary => {
  const poorOnSetup = mesh.poorUnder.reduce((n, u) => n + u.poor, 0)
  const made = `${plural(mesh.elements, ELEMENTS)} of ${formatNumber(mesh.size)} mm`
  const poor = mesh.quality.poor
  const sentence =
    poor === 0
      ? `${made}, none poor (quality below ${POOR_ELEMENT_QUALITY}); the worst is ${formatNumber(mesh.quality.min, 2)}.`
      : `${made}; ${formatCountOf(poor, mesh.elements)} are poor (quality below ${POOR_ELEMENT_QUALITY}), ${
          mesh.poorUnder.length === 0
            ? "none where a fixture or load acts"
            : `some where ${listed(mesh.poorUnder.map((u) => u.label))} ${mesh.poorUnder.length === 1 ? "acts" : "act"}`
        }.`
  return {
    elements: mesh.elements,
    nodes: mesh.nodes,
    size: mesh.size,
    quality: { ...mesh.quality, poorOnSetup },
    sentence,
  }
}

/** "12 (0.05%)". */
const formatCountOf = (n: number, of: number): string =>
  `${formatCount(n)} (${formatPercent((100 * n) / Math.max(1, of))})`
