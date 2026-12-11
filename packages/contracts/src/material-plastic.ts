import { Schema } from "effect"
import { StressSchema } from "./quantities"

/*
 * A metal's true stress-strain curve past yield, for nonlinear static studies with plasticity
 * (PRD H10, docs/PARITY.md ST-12). Loadpath never invents one: a curve exists only where the
 * person, their company's standards or the library gives it with a source, and a plastic study
 * whose material has none is refused before it runs (study.check, `PlasticCurveMissing`).
 *
 * The points are what CalculiX's `*PLASTIC` card takes (isotropic hardening): true (Cauchy) stress
 * against true equivalent plastic strain, the first at zero plastic strain (first yield). Past the
 * last point CalculiX holds the stress flat (`incplas.f`), so a plastic strain beyond it is read
 * on a curve nobody measured: the summary says so (the `curveRange` check). One point is an
 * elastic-perfectly-plastic material: flat from first yield, with no data range to leave.
 */

/** More points than any published curve needs, and well within what ccx 2.24 reads per curve. */
export const PLASTIC_CURVE_MAX_POINTS = 50

const PlasticPointSchema = Schema.Struct({
  stress: StressSchema.annotate({ description: 'True stress, e.g. "276 MPa".' }),
  strain: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })).annotate({
    description: "True plastic strain as a fraction: 0 at first yield, 0.02 for 2%.",
  }),
})

/** Why the points do not make a curve CalculiX can harden along, or undefined when they do. */
const curveProblem = (
  points: readonly { readonly stress: { readonly value: number }; readonly strain: number }[],
): string | undefined => {
  if (points.length > PLASTIC_CURVE_MAX_POINTS)
    return `a curve takes at most ${PLASTIC_CURVE_MAX_POINTS} points.`
  if (points[0]?.strain !== 0)
    return "the first point is first yield: give it a plastic strain of 0."
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    if (a === undefined || b === undefined) continue
    if (!(b.strain > a.strain)) return "plastic strains must increase from point to point."
    // Softening (a falling true stress) localises and depends on the mesh: not a curve to solve on.
    if (b.stress.value < a.stress.value)
      return "true stress must not fall as plastic strain grows (no softening)."
  }
  return undefined
}

export const PlasticCurveSchema = Schema.Struct({
  points: Schema.NonEmptyArray(PlasticPointSchema).annotate({
    description:
      'True stress against true plastic strain, first yield first: [{"stress": "250 MPa", "strain": 0}, {"stress": "320 MPa", "strain": 0.1}]. One point is perfectly plastic.',
  }),
  source: Schema.NonEmptyString.annotate({
    description:
      "Where the curve comes from: the test report, specification or handbook figure. Required: Loadpath never makes a curve up.",
  }),
})
  .check(Schema.makeFilter((c) => curveProblem(c.points)))
  .annotate({
    identifier: "PlasticCurve",
    description:
      "The material's true stress-strain curve past yield, with its source, for studies with plasticity.",
  })
export type PlasticCurve = typeof PlasticCurveSchema.Type
export type PlasticCurveJson = typeof PlasticCurveSchema.Encoded

/** A curve in internal units (MPa), as the study and the solver read it. */
export interface PlasticCurveData {
  readonly points: readonly [PlasticPoint, ...PlasticPoint[]]
  readonly source: string
}

export interface PlasticPoint {
  /** True stress, MPa. */
  readonly stress: number
  /** True plastic strain, a fraction. */
  readonly strain: number
}

/** The decoded curve in internal units. */
export const plasticCurveData = (curve: PlasticCurve): PlasticCurveData => {
  const [first, ...rest] = curve.points
  const point = (p: typeof first): PlasticPoint => ({ stress: p.stress.value, strain: p.strain })
  return { points: [point(first), ...rest.map(point)], source: curve.source }
}

/**
 * The last plastic strain the curve has data for: past it CalculiX holds the stress flat. Null
 * for a one-point (perfectly plastic) curve, which is flat by definition.
 */
export const curveEnd = (curve: PlasticCurveData): number | null =>
  curve.points.length === 1 ? null : (curve.points.at(-1)?.strain ?? null)
