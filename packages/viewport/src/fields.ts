import { POOR_ELEMENT_QUALITY, singularStressText } from "@loadpath/contracts"

/**
 * How each result field is named on screen, in SolidWorks Simulation's words. One table shared by
 * the interactive viewport (legend, study tree) and the headless renderer, so the two never drift.
 */

export interface FieldPresentation {
  /** Legend quantity, e.g. "von Mises". */
  readonly quantity: string
  /** Legend unit in SolidWorks notation, or null for a dimensionless field. */
  readonly unit: string | null
  /** Short unit for callouts and probes ("274.1 MPa"), or null for a dimensionless field. */
  readonly shortUnit: string | null
  /**
   * The plot's name and what it shows, in words: the study tree's row and hover text, and
   * `plotName` ("Stress1 (von Mises)") everywhere else.
   */
  readonly plot: { readonly name: string; readonly note: string }
  /**
   * True when values in excluded singular regions are not real (stress and what derives from
   * it). Renders of these fields must say which vertices are trusted.
   */
  readonly singular: boolean
  /**
   * Which extremes get a callout. Only the one that matters: the peak for stress and displacement
   * (the other end, a 0.0077 MPa corner, is noise next to it), the minimum for a factor of safety.
   */
  readonly callouts: readonly ("max" | "min")[]
  /** True when low values are the danger (factor of safety): they take the red end. */
  readonly inverted: boolean
  /** True when the legend marks the yield strength (fields in stress units). */
  readonly yieldMarker: boolean
  /** A line under the legend that says what the values are, when the heading cannot. */
  readonly note: string | null
  /**
   * The colour scale: the person's map for a magnitude, "diverging" (blue compression, red
   * tension, zero in the middle) for a signed stress, "twoTone" split at the target.
   */
  readonly scheme: "sequential" | "diverging" | "twoTone"
  /**
   * What a "limit" legend range ends at: the yield strength, ± yield for a signed stress, the
   * target safety factor (1, yield, when unset); null when the field has no such limit.
   */
  readonly limit: "yield" | "yieldBothWays" | "target" | null
}

export const RESULT_FIELD_PRESENTATION = {
  vonMises: {
    quantity: "von Mises",
    unit: "MPa",
    shortUnit: "MPa",
    plot: { name: "Stress1", note: "von Mises" },
    singular: true,
    callouts: ["max"],
    inverted: false,
    yieldMarker: true,
    note: null,
    scheme: "sequential",
    limit: "yield",
  },
  // Each element's own stress at the node, the largest there: no averaging across elements.
  vonMisesElement: {
    quantity: "von Mises",
    unit: "MPa",
    shortUnit: "MPa",
    plot: { name: "Stress1", note: "von Mises" },
    singular: true,
    callouts: ["max"],
    inverted: false,
    yieldMarker: true,
    note: "Element values, not averaged",
    scheme: "sequential",
    limit: "yield",
  },
  displacement: {
    quantity: "URES",
    unit: "mm",
    shortUnit: "mm",
    plot: { name: "Displacement1", note: "Res disp" },
    singular: false,
    callouts: ["max"],
    inverted: false,
    yieldMarker: false,
    note: null,
    scheme: "sequential",
    limit: null,
  },
  safetyFactor: {
    quantity: "Factor of Safety",
    unit: null,
    shortUnit: null,
    plot: { name: "Factor of Safety1", note: "Max von Mises Stress" },
    singular: true,
    callouts: ["min"],
    inverted: true,
    yieldMarker: false,
    note: null,
    scheme: "sequential",
    limit: "target",
  },
  // The Zienkiewicz–Zhu estimate as a ratio to the part's mean, never a percentage of a stress.
  // SolidWorks files it as a stress plot (ERR); named Stress1 too, it sat in Results as a second
  // Stress1, so it carries its own name.
  error: {
    quantity: "Energy norm error",
    unit: null,
    shortUnit: null,
    plot: { name: "Error1", note: "Energy norm error" },
    singular: true,
    callouts: ["max"],
    inverted: false,
    yieldMarker: false,
    note: "Relative to the part's mean stress",
    scheme: "sequential",
    limit: null,
  },
  // The principal stresses, signed: the sign says tension or compression, which von Mises cannot.
  principalMax: {
    quantity: "Principal stress P1",
    unit: "MPa",
    shortUnit: "MPa",
    plot: { name: "Stress2", note: "1st principal" },
    singular: true,
    callouts: [],
    inverted: false,
    yieldMarker: false,
    note: "Red tension, blue compression",
    scheme: "diverging",
    limit: "yieldBothWays",
  },
  principalMin: {
    quantity: "Principal stress P3",
    unit: "MPa",
    shortUnit: "MPa",
    plot: { name: "Stress3", note: "3rd principal" },
    singular: true,
    callouts: [],
    inverted: false,
    yieldMarker: false,
    note: "Red tension, blue compression",
    scheme: "diverging",
    limit: "yieldBothWays",
  },
  // Equivalent plastic strain of a run with plasticity, in percent (0.4 = 0.4%). A spot that
  // grows with the mesh (a sharp corner, a support's edge) is excluded, as for stress. The plot
  // name is our own: no public source for the incumbent's name for this plot was confirmed.
  plasticStrain: {
    quantity: "Equivalent plastic strain",
    unit: "%",
    shortUnit: "%",
    plot: { name: "Strain1", note: "Equivalent plastic" },
    singular: true,
    callouts: ["max"],
    inverted: false,
    yieldMarker: false,
    note: "Zero where the material stays elastic",
    scheme: "sequential",
    limit: null,
  },
  // The safety factor in two colours split at the target: SolidWorks' "areas below factor of
  // safety". The minimum keeps its callout; the legend says how much of the part is below.
  belowTarget: {
    quantity: "Factor of Safety",
    unit: null,
    shortUnit: null,
    plot: { name: "Factor of Safety1", note: "Areas below target" },
    singular: true,
    callouts: ["min"],
    inverted: true,
    yieldMarker: false,
    note: null,
    scheme: "twoTone",
    limit: null,
  },
  // A fatigue study's Miner's sum of its required cycles at each node: 1 is the end of its life.
  // Read from the same trusted stress as the verdict, so singular regions are hatched.
  damage: {
    quantity: "Fatigue damage",
    unit: null,
    shortUnit: null,
    plot: { name: "Fatigue1", note: "Miner's damage" },
    singular: true,
    callouts: [],
    inverted: false,
    yieldMarker: false,
    note: "Miner's sum of the required cycles; fails above 1",
    scheme: "sequential",
    limit: null,
  },
  // A heat solve's temperature: both ends matter (the hottest point is judged, the coldest says
  // how far the heat spread), so both get a callout. Never singular: temperature is always real.
  temperature: {
    quantity: "Temperature",
    unit: "°C",
    shortUnit: "°C",
    plot: { name: "Thermal1", note: "Temperature" },
    singular: false,
    callouts: ["max", "min"],
    inverted: false,
    yieldMarker: false,
    note: null,
    scheme: "sequential",
    limit: null,
  },
  // The heat flux's magnitude: where heat crowds through the part.
  heatFlux: {
    quantity: "Heat flux",
    unit: "W/m²",
    shortUnit: "W/m²",
    plot: { name: "Thermal2", note: "Heat flux" },
    singular: false,
    callouts: ["max"],
    inverted: false,
    yieldMarker: false,
    note: null,
    scheme: "sequential",
    limit: null,
  },
  // Element quality before any solve: Gmsh's scaled inverse condition number, worst element at
  // each vertex. Low is the danger, as for a factor of safety.
  meshQuality: {
    quantity: "Element quality",
    unit: null,
    shortUnit: null,
    plot: { name: "Mesh quality", note: "Element SICN" },
    singular: false,
    callouts: ["min"],
    inverted: true,
    yieldMarker: false,
    note: `Poor below ${POOR_ELEMENT_QUALITY}; 1 is ideal`,
    scheme: "sequential",
    limit: null,
  },
} as const satisfies Record<string, FieldPresentation>

export type ResultFieldKey = keyof typeof RESULT_FIELD_PRESENTATION

const isResultFieldKey = (key: string): key is ResultFieldKey =>
  Object.hasOwn(RESULT_FIELD_PRESENTATION, key)

/** Every field the viewport plots, in the table's order. */
export const RESULT_FIELD_KEYS: readonly ResultFieldKey[] =
  Object.keys(RESULT_FIELD_PRESENTATION).filter(isResultFieldKey)

/** Fields whose values inside singular regions are not real. */
export type SingularFieldKey = {
  [K in ResultFieldKey]: (typeof RESULT_FIELD_PRESENTATION)[K]["singular"] extends true ? K : never
}[ResultFieldKey]

/** "von Mises (MPa)", "URES (mm)", "Factor of Safety". */
export const legendTitle = (field: ResultFieldKey): string => {
  const p: FieldPresentation = RESULT_FIELD_PRESENTATION[field]
  return p.unit === null ? p.quantity : `${p.quantity} (${p.unit})`
}

/** "Stress1": the plot's row in the study tree, one per quantity. */
export const plotLabel = (field: ResultFieldKey): string =>
  RESULT_FIELD_PRESENTATION[field].plot.name

/** "Stress1 (von Mises)". */
export const plotName = (field: ResultFieldKey): string => {
  const { name, note } = RESULT_FIELD_PRESENTATION[field].plot
  return `${name} (${note})`
}

/** "Bracket static · Stress1 (von Mises)". */
export const plotTitle = (study: string, field: ResultFieldKey): string =>
  `${study} · ${plotName(field)}`

/**
 * A fragment is hatched (singular, not a real value) when no more than this share of its weight
 * comes from trusted vertices. Both renderers read validity from its own per-vertex flag and leave
 * values untouched, so a fragment next to a singular region never takes a colour from a sentinel.
 */
export const HATCH_AT = 0.5

/** Hatching alternates the above-scale grey with the same grey dimmed to this (linear light). */
export const HATCH_DIM = 0.55

/**
 * How the app viewport hatches an excluded region: thin diagonal lines over the contour colour
 * there (the top of the scale, since a singular value is above it), not a flat grey that reads as
 * missing geometry. Lines are `HATCH_LINE_PX` wide every `HATCH_PERIOD_PX` CSS pixels and darken
 * the colour under them to `HATCH_INK` of itself.
 */
export const HATCH_PERIOD_PX = 7
export const HATCH_LINE_PX = 1.5
export const HATCH_INK = 0.35

/**
 * A probe or section reading inside a hatched region, which no record names: the value is not
 * real, so no number. Named spots say their own name (`singularLabel`).
 */
export const SINGULAR_LINE = "Left out, not a real stress"

/** A singular spot's stress on the two meshes of the convergence check, MPa. */
export interface SingularStress {
  readonly first: number
  readonly refined: number
}

const capitalised = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * A singular spot's label on the part and in a PNG, from its record (contracts singularName):
 * "The edge of the fixed support, left out". Its evidence is formatRefinement, as in the verdict.
 */
export const singularLabel = (name: string): string => `${capitalised(name)}, left out`

/** The stress plots, where the record's refined peak is the hatched region's value. */
const VON_MISES: ReadonlySet<ResultFieldKey> = new Set(["vonMises", "vonMisesElement"])

/**
 * The legend's hatch note, from the records, never from the plotted values: "Hatched: the edge of
 * the fixed support, 90.33 MPa left out". The number only on a von Mises plot, where it is the
 * record's own; on other plots the name alone.
 */
export const hatchNote = (
  field: ResultFieldKey,
  spots: readonly { readonly name: string; readonly stress: SingularStress | null }[],
): string => {
  const peaks = VON_MISES.has(field)
    ? spots.flatMap((s) => (s.stress === null ? [] : [s.stress.refined]))
    : []
  const first = spots[0]
  if (first === undefined) return `Hatched: ${SINGULAR_LINE.toLowerCase()}`
  if (spots.length === 1)
    return `Hatched: ${first.name}, ${peaks.length === 1 ? `${singularStressText(peaks[0] ?? 0)} ` : ""}left out`
  return `Hatched: ${spots.length} spots left out${peaks.length > 0 ? `, up to ${singularStressText(Math.max(...peaks))}` : ""}`
}

/** An isolate view mixes every trusted fragment this far toward the part grey. */
export const ISOLATE_DIM = 0.8

/** The shared hatch rule, for the headless rasteriser and the tests of the browser shader. */
export const isHatched = (trustWeight: number): boolean => trustWeight <= HATCH_AT
