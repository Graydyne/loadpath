import { Schema } from "effect"
import { CyclesSchema } from "./analysis/fatigue"
import { formatNumber } from "./format"
import type { FatigueData, FatigueTest, SNCurve } from "./material-fatigue"
import { StressSchema } from "./quantities"

/*
 * Fatigue data as a custom or company material gives it: an endurance limit, a Basquin fit or
 * measured points, each with its source in words (a custom curve must name one, docs/specs/
 * DECISIONS.md). Decoded once here; the study reads the curve it makes (fatigueDataOf).
 */

const Source = Schema.NonEmptyString.annotate({
  description: 'Where the data come from: a book, its table and page, or "own test data".',
})

const TESTS = ["axial", "rotatingBending"] as const satisfies readonly FatigueTest[]
const Test = Schema.optionalKey(
  Schema.Literals(TESTS).annotate({ description: 'The test behind the data (default "axial").' }),
)

const EnduranceInput = Schema.Struct({
  kind: Schema.Literal("endurance"),
  limit: StressSchema.annotate({
    description: 'S\'e, the polished rotating-beam endurance limit, e.g. "310 MPa".',
  }),
  f: Schema.Finite.check(Schema.isBetween({ minimum: 0.5, maximum: 1 })).annotate({
    description: "The share of the ultimate strength reached at 10³ cycles (Shigley Fig. 6-18).",
  }),
  source: Source,
})

const BasquinInput = Schema.Struct({
  kind: Schema.Literal("basquin"),
  coefficient: StressSchema.annotate({ description: 'a in σa = a·N^b, e.g. "924 MPa".' }),
  exponent: Schema.Finite.check(
    Schema.isBetween({ minimum: -1, maximum: 0, exclusiveMaximum: true }),
  ).annotate({ description: "b in σa = a·N^b, negative, e.g. -0.085." }),
  from: CyclesSchema,
  to: CyclesSchema,
  test: Test,
  source: Source,
}).check(
  Schema.makeFilter(
    (c) =>
      c.from.value < c.to.value || "a Basquin fit's `from` must be fewer cycles than its `to`.",
  ),
)

const PointsInput = Schema.Struct({
  kind: Schema.Literal("points"),
  points: Schema.Array(Schema.Tuple([CyclesSchema, StressSchema]))
    .check(Schema.isMinLength(2))
    .annotate({
      description:
        'Fully reversed [cycles, amplitude] pairs, cycles rising, e.g. [["1e3", "560 MPa"], ["1e6", "310 MPa"]].',
    }),
  test: Test,
  source: Source,
}).check(
  Schema.makeFilter((c) => {
    let before: (typeof c.points)[number] | null = null
    for (const [i, point] of c.points.entries()) {
      const [n1, s1] = point
      if (before !== null && !(n1.value > before[0].value))
        return `S-N point ${i + 1} (${n1.text} cycles) must have more cycles than the one before it.`
      if (before !== null && s1.value > before[1].value)
        return `S-N point ${i + 1} (${s1.text}) must not be above the one before it: amplitude falls as cycles rise.`
      before = point
    }
    return undefined
  }),
)

export const FatigueInputSchema = Schema.Union([
  EnduranceInput,
  BasquinInput,
  PointsInput,
]).annotate({
  identifier: "FatigueInput",
  description:
    'Fatigue data with its source: {"kind": "endurance", "limit", "f"}, {"kind": "basquin", "coefficient", "exponent", "from", "to"} or {"kind": "points", "points"}.',
})
export type FatigueInput = typeof FatigueInputSchema.Type

const TEST_WORDS: { readonly [K in FatigueTest]: string } = {
  axial: "axial tests",
  rotatingBending: "rotating-bending tests",
}

/** The curve a material's fatigue input describes, its conditions in words, and its source. */
export const fatigueDataOf = (input: FatigueInput): FatigueData => {
  const curve = curveOf(input)
  const conditions =
    input.kind === "endurance"
      ? `Endurance limit ${input.limit.text} for polished rotating-beam specimens, ${formatNumber(input.f)} of the ultimate strength at 10³ cycles.`
      : input.kind === "basquin"
        ? `Basquin fit σa = ${input.coefficient.text}·N^${formatNumber(input.exponent)} from ${input.from.text} to ${input.to.text} cycles, from ${TEST_WORDS[input.test ?? "axial"]} at zero mean stress.`
        : `${input.points.length} measured points from ${input.points[0]?.[0].text ?? ""} to ${input.points.at(-1)?.[0].text ?? ""} cycles, from ${TEST_WORDS[input.test ?? "axial"]} at zero mean stress.`
  return { curve, conditions, source: input.source }
}

const curveOf = (input: FatigueInput): SNCurve => {
  switch (input.kind) {
    case "endurance":
      return { kind: "endurance", limit: input.limit.value, f: input.f }
    case "basquin":
      return {
        kind: "basquin",
        coefficient: input.coefficient.value,
        exponent: input.exponent,
        from: input.from.value,
        to: input.to.value,
        test: input.test ?? "axial",
      }
    case "points":
      return {
        kind: "points",
        points: input.points.map(([n, s]) => ({ cycles: n.value, amplitude: s.value })),
        test: input.test ?? "axial",
      }
  }
}
