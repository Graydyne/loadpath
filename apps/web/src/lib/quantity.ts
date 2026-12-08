import {
  dimensionNoun,
  displayUnit,
  formatNumber,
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
      /** The text as the command will carry it: trimmed, or arithmetic's result ("300 N"). */
      readonly text: string
      /** The field held arithmetic ("1200 N / 4"), worked out to `text`. */
      readonly worked: boolean
      /** The value in the unit the app shows its kind in ("1 kN" → "1,000 N", never "t/mm³"). */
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

/**
 * The unit the app shows each kind of quantity in: the field's echo and its suggested fix. The
 * solver's own unit where people read it (N, MPa, mm); never one only the solver uses (t/mm³, mW).
 */
const SHOWN_UNIT: Record<Dimension, string> = {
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
  moment: "N*m",
  angle: "deg",
  foundationModulus: "N/mm^3",
  stiffness: "N/mm",
  rotationalStiffness: "N*m/rad",
  time: "s",
  velocity: "m/s",
}

/** How many internal units one shown unit is: 1 g/cm³ is 1e-9 t/mm³. */
const SHOWN_SCALE = Object.fromEntries(
  (Object.keys(SHOWN_UNIT) as Dimension[]).map((d) => {
    const one = parseQuantityField(`1 ${SHOWN_UNIT[d]}`, d, "any")
    if (Result.isFailure(one)) throw new Error(`${SHOWN_UNIT[d]} is not a unit of ${d}`)
    return [d, one.success.value]
  }),
) as Record<Dimension, number>

const shown = (value: number, d: Dimension) =>
  `${formatNumber(value / SHOWN_SCALE[d])} ${displayUnit(SHOWN_UNIT[d])}`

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
      // In arithmetic, the term: "3 mm is a length; this needs a force."
      const term = p.within === undefined ? p.unit : `${p.number} ${p.unit}`
      return `${term} is ${actual}; this needs ${noun}.`
    }
    case "not-positive":
      return "Must be more than zero."
    case "zero":
      return "Must not be zero."
    case "syntax":
      return p.detail
    case "divide-by-zero":
      return "It divides by zero."
    case "bare-in-sum":
      return "Give every number you add a unit."
    case "unit-product":
      return "Multiply or divide by plain numbers only."
  }
}

export function parseField(input: string, kind: QuantityKind): ParsedQuantity {
  const dim: Dimension = kind.dimension === "force-or-mass" ? "force" : kind.dimension
  const res = parseQuantityField(input, kind.dimension, kind.sign)
  if (Result.isSuccess(res))
    return {
      ok: true,
      text: res.success.text,
      worked: res.success.text !== input.trim(),
      internal: shown(
        res.success.dimension === "mass" ? res.success.value * STANDARD_GRAVITY : res.success.value,
        dim,
      ),
    }
  const { problem, error } = res.failure
  const bare = input.trim()
  const suggestion =
    problem.kind === "no-unit"
      ? `${bare} ${displayUnit(SHOWN_UNIT[dim])}`
      : problem.kind === "unknown-unit"
        ? `${problem.number} ${displayUnit(SHOWN_UNIT[dim])}`
        : problem.kind === "not-positive" && bare.startsWith("-")
          ? bare.slice(1).trim()
          : null
  return { ok: false, error, say: say(problem, kind), suggestion }
}
