import { Brand, Result, Schema } from "effect"
import { type LoadpathError, loadpathError } from "../errors"
import { hasKey, stringCodec } from "../schema-util"

/*
 * Fatigue's own contract values (docs/specs/study-types/09-fatigue.md): how the study's load is
 * cycled, and a count of cycles. Declared with their final shapes by the study-types foundation,
 * so the fatigue lane fills behaviour without editing the shared unions.
 */

/** How the study's load is cycled: the loads are the peak, the cycle says what the valley is. */
export const CycleSchema = Schema.Union([
  /** The load swings from +F to −F. */
  Schema.Struct({ kind: Schema.Literal("reversed") }),
  /** From zero to +F. */
  Schema.Struct({ kind: Schema.Literal("zeroBased") }),
  /** Fmin / Fmax. */
  Schema.Struct({
    kind: Schema.Literal("ratio"),
    ratio: Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 0.95 })),
  }),
]).annotate({
  identifier: "Cycle",
  description:
    'How the load is cycled: {"kind": "reversed"} (+F to −F), {"kind": "zeroBased"} (0 to F) or {"kind": "ratio", "ratio": -0.5} (Fmin/Fmax, −1 to 0.95).',
})
export type Cycle = typeof CycleSchema.Type

/** A whole number of load cycles, at least one. */
export type Cycles = number & Brand.Brand<"Cycles">
const cycles = Brand.nominal<Cycles>()

/** A cycle count as written ("1e6", "2 million") and its value. */
export interface CycleCount {
  readonly value: Cycles
  readonly text: string
}

const SCALE: Readonly<Record<string, number>> = {
  "": 1,
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
}

const COUNT_RE = /^([0-9]*\.?[0-9]+(?:e[+-]?[0-9]+)?)\s*(thousand|million|billion)?$/i

/** Parse a count of cycles: "1e6", "2 million", "250000". */
export const parseCycles = (input: string): Result.Result<CycleCount, LoadpathError> => {
  const text = input.trim()
  const m = COUNT_RE.exec(text)
  const value = m ? Number(m[1]) * (SCALE[(m[2] ?? "").toLowerCase()] ?? Number.NaN) : Number.NaN
  return Number.isSafeInteger(value) && value >= 1
    ? Result.succeed({ value: cycles(value), text })
    : Result.fail(
        loadpathError(
          "QuantityInvalid",
          `"${input}" is not a number of cycles.`,
          'Write a whole number of cycles, at least 1, e.g. "1e6", "2 million" or "250000".',
        ),
      )
}

export const CyclesSchema = stringCodec<CycleCount>({
  identifier: "Cycles",
  description: 'A number of load cycles, e.g. "1e6" or "2 million".',
  examples: ["1e6", "2 million"],
  is: hasKey<CycleCount>("text"),
  parse: parseCycles,
  format: (c) => c.text,
})

// ---------------------------------------------------------------------------------------------
// How the material's curve is applied (Marin's factors, mean stress, the stress measure)

/**
 * The part's surface finish, for Marin's surface factor ka = a·Su^b (Budynas and Nisbett,
 * _Shigley's Mechanical Engineering Design_, 10th ed., Table 6-2). "polished" is the specimens'
 * own finish: no factor.
 */
export const SURFACES = ["polished", "ground", "machined", "hotRolled", "asForged"] as const
export type Surface = (typeof SURFACES)[number]

export const SURFACE_WORDS: { readonly [K in Surface]: string } = {
  polished: "polished",
  ground: "ground",
  machined: "machined or cold-drawn",
  hotRolled: "hot-rolled",
  asForged: "as forged",
}

/** Survival probabilities with a reliability factor in Shigley Table 6-5; 0.5 is the curve's own. */
export const RELIABILITIES = [0.5, 0.9, 0.95, 0.99, 0.999] as const
export type Reliability = (typeof RELIABILITIES)[number]

/** How a mean stress lowers the allowed amplitude, for a curve measured at zero mean stress. */
export const MEAN_STRESS_MODELS = ["goodman", "gerber", "soderberg"] as const
export type MeanStressModel = (typeof MEAN_STRESS_MODELS)[number]

export const MEAN_STRESS_WORDS: { readonly [K in MeanStressModel]: string } = {
  goodman: "Goodman",
  gerber: "Gerber",
  soderberg: "Soderberg",
}

/**
 * The equivalent stress the curve is entered with. Signed von Mises suits ductile metals; the
 * largest principal stress suits brittle-ish ones (cast irons, hard steels), where cracks open
 * under tension.
 */
export const STRESS_MEASURES = ["signedVonMises", "maxPrincipal"] as const
export type StressMeasure = (typeof STRESS_MEASURES)[number]

export const STRESS_MEASURE_WORDS: { readonly [K in StressMeasure]: string } = {
  signedVonMises: "signed von Mises stress",
  maxPrincipal: "signed principal stress of largest magnitude",
}

/**
 * How the governing stress is carried, for Marin's load factor kc on a curve from rotating-bending
 * tests (Shigley §6-9: 1 in bending, 0.85 in axial loading). Curves from axial tests need none.
 */
export const LOADINGS = ["bending", "axial"] as const
export type Loading = (typeof LOADINGS)[number]

/**
 * One block of a load spectrum: the study's loads times `scale` at the peak, cycled as `cycle`,
 * for `cycles` cycles. The damage of every block adds up by the Palmgren–Miner rule.
 */
export const BlockSchema = Schema.Struct({
  scale: Schema.Finite.check(Schema.isGreaterThan(0)).annotate({
    description: "The peak as a multiple of the study's loads, e.g. 0.8.",
  }),
  cycle: CycleSchema,
  cycles: CyclesSchema,
}).annotate({ identifier: "Block" })
export type Block = typeof BlockSchema.Type
