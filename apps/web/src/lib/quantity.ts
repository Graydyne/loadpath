import {
  dimensionNoun,
  displayUnit,
  formatQuantity,
  parseQuantityField,
  STANDARD_GRAVITY,
  type Dimension,
  type LoadpathError,
  type QuantityProblem,
  type SignRule,
} from "@loadpath/contracts"
import { Result } from "effect"

/**
 * What a unit field accepts. "force-or-mass" also takes "5 kg" (its weight). The parsing is the
 * server's own (@loadpath/contracts), so a value the field accepts is one the command accepts.
 */
export interface QuantityKind {
  readonly dimension: Dimension | "force-or-mass"
  readonly sign: SignRule
}

export type ParsedQuantity =
  | {
      readonly ok: true
      /** The trimmed text, as the command will carry it. */
      readonly text: string
      /** The value in Loadpath's internal unit ("1 kN" → "1000 N"). */
      readonly internal: string
    }
  | {
      readonly ok: false
      /** The agent's error, with every accepted unit. */
      readonly error: LoadpathError
      /** The same, for people: one short line ("Nm is a moment; this needs a force."). */
      readonly say: string
      /** A one-click fix when there is an obvious one ("500" → "500 N"). */
      readonly suggestion: string | null
    }

const INTERNAL_UNIT: Record<Dimension, string> = {
  length: "mm",
  area: "mm^2",
  force: "N",
  pressure: "MPa",
  acceleration: "m/s^2",
  density: "g/cm^3",
  mass: "kg",
  thermalExpansion: "/K",
  thermalConductivity: "W/(m*K)",
  frequency: "Hz",
  temperature: "°C",
  filmCoefficient: "W/(m^2*K)",
  heatFlux: "W/m^2",
  power: "W",
  specificHeat: "J/(kg*K)",
  angularVelocity: "rpm",
}

const bareNoun = (d: Dimension) => dimensionNoun(d).replace(/^an? /, "")

/** One short line for a refused value; the field's "Use …" button carries the fix. */
function say(p: QuantityProblem, kind: QuantityKind): string {
  const noun = kind.dimension === "force-or-mass" ? "a force" : dimensionNoun(p.expected)
  switch (p.kind) {
    case "not-a-quantity":
    case "not-finite":
      return `Write a number and a unit.`
    case "no-unit":
      return "Add a unit."
    case "unknown-unit":
      return `"${p.unit}" isn't ${kind.dimension === "force-or-mass" ? "a force" : `${/^[aeiou]/.test(bareNoun(p.expected)) ? "an" : "a"} ${bareNoun(p.expected)}`} unit.`
    case "wrong-quantity": {
      const actual = typeof p.actual === "string" ? dimensionNoun(p.actual) : p.actual.noun
      return `${p.unit} is ${actual}; this needs ${noun}.`
    }
    case "not-positive":
      return "Must be more than zero."
    case "zero":
      return "Must not be zero."
  }
}

export function parseField(input: string, kind: QuantityKind): ParsedQuantity {
  const dim: Dimension = kind.dimension === "force-or-mass" ? "force" : kind.dimension
  const res = parseQuantityField(input, kind.dimension, kind.sign)
  if (Result.isSuccess(res))
    return {
      ok: true,
      text: input.trim(),
      internal: formatQuantity(
        res.success.dimension === "mass" ? res.success.value * STANDARD_GRAVITY : res.success.value,
        dim,
      ),
    }
  const { problem, error } = res.failure
  const bare = input.trim()
  const suggestion =
    problem.kind === "no-unit"
      ? `${bare} ${displayUnit(INTERNAL_UNIT[dim])}`
      : problem.kind === "unknown-unit"
        ? `${problem.number} ${displayUnit(INTERNAL_UNIT[dim])}`
        : problem.kind === "not-positive" && bare.startsWith("-")
          ? bare.slice(1).trim()
          : null
  return { ok: false, error, say: say(problem, kind), suggestion }
}
