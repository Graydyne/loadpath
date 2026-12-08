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
