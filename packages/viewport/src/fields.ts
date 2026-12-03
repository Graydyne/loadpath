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
  /** Plot name as the study tree shows it, e.g. "Stress1 (-vonMises-)". */
  readonly plot: string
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
}

export const RESULT_FIELD_PRESENTATION = {
  vonMises: {
    quantity: "von Mises",
    unit: "N/mm^2 (MPa)",
    shortUnit: "MPa",
    plot: "Stress1 (-vonMises-)",
    singular: true,
    callouts: ["max"],
    inverted: false,
    yieldMarker: true,
  },
  displacement: {
    quantity: "URES",
    unit: "mm",
    shortUnit: "mm",
    plot: "Displacement1 (-Res disp-)",
    singular: false,
    callouts: ["max"],
    inverted: false,
    yieldMarker: false,
  },
  safetyFactor: {
    quantity: "Factor of Safety",
    unit: null,
    shortUnit: null,
    plot: "Factor of Safety1 (-Max von Mises Stress-)",
    singular: true,
    callouts: ["min"],
    inverted: true,
    yieldMarker: false,
  },
} as const satisfies Record<string, FieldPresentation>

export type ResultFieldKey = keyof typeof RESULT_FIELD_PRESENTATION

/** Fields whose values inside singular regions are not real. */
export type SingularFieldKey = {
  [K in ResultFieldKey]: (typeof RESULT_FIELD_PRESENTATION)[K]["singular"] extends true ? K : never
}[ResultFieldKey]

/** "von Mises (N/mm^2 (MPa))", "URES (mm)", "Factor of Safety". */
export const legendTitle = (field: ResultFieldKey): string => {
  const p: FieldPresentation = RESULT_FIELD_PRESENTATION[field]
  return p.unit === null ? p.quantity : `${p.quantity} (${p.unit})`
}

/** "Bracket static · Stress1 (-vonMises-)". */
export const plotTitle = (study: string, field: ResultFieldKey): string =>
  `${study} · ${RESULT_FIELD_PRESENTATION[field].plot}`

/**
 * A fragment is hatched (singular, not a real value) when no more than this share of its weight
 * comes from trusted vertices. Both renderers read validity from its own per-vertex flag and leave
 * values untouched, so a fragment next to a singular region never takes a colour from a sentinel.
 */
export const HATCH_AT = 0.5

/** Hatching alternates the above-scale grey with the same grey dimmed to this (linear light). */
export const HATCH_DIM = 0.55

/** The shared hatch rule, for the headless rasteriser and the tests of the browser shader. */
export const isHatched = (trustWeight: number): boolean => trustWeight <= HATCH_AT
