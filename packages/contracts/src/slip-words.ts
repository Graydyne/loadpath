import { Result } from "effect"
import { commandNumber, formatNumber, tidyNumbers } from "./format"
import type { Slip, SlipFit, SlipQuantity } from "./material-ranges"
import { type Dimension, displayUnit, parseQuantity, unitsOf } from "./units"

/*
 * A unit slip in words, the same wherever one is named (materials, loads, part size, and the
 * later specs' torque, mass and stiffness checks): what the typed value looks like, and the value
 * to put in its place.
 */

const DIMENSION: Readonly<Record<SlipQuantity, Dimension>> = {
  stress: "pressure",
  density: "density",
  length: "length",
  acceleration: "acceleration",
  force: "force",
}

/** A quantity as typed, as people read it: "2700 g/cm^3" → "2700 g/cm³", "29000 MPa" → "29,000 MPa". */
export const typedWords = (text: string): string => tidyNumbers(displayUnit(text.trim()))

/** The unit people read each quantity in, by size: [unit, its size in the internal unit]. */
const SHOWN: Readonly<Record<SlipQuantity, (v: number) => readonly [string, number]>> = {
  stress: (v) => (v >= 1000 ? ["GPa", 1000] : ["MPa", 1]),
  density: () => ["g/cm^3", 1e-9],
  length: (v) => (v >= 1000 ? ["m", 1000] : ["mm", 1]),
  acceleration: () => ["m/s^2", 1000],
  force: (v) => (v >= 1000 ? ["kN", 1000] : ["N", 1]),
}

/** A value in internal units, as people read it: 2.7e-9 t/mm³ → "2.7 g/cm³". */
export const shownQuantity = (value: number, quantity: SlipQuantity): string => {
  const [unit, size] = SHOWN[quantity](Math.abs(value))
  return `${formatNumber(value / size)} ${displayUnit(unit)}`
}

/** The same value as a command takes it: 2.7e-9 t/mm³ → "2.7 g/cm^3". */
export const commandQuantity = (value: number, quantity: SlipQuantity): string => {
  const [unit, size] = SHOWN[quantity](Math.abs(value))
  return `${commandNumber(value / size)} ${unit}`
}

const SPLIT = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(\S.*?)\s*$/

const unitSize = (unit: string, dimension: Dimension): number | null =>
  Result.match(parseQuantity(`1 ${unit}`, dimension, "positive"), {
    onSuccess: (q) => q.value,
    onFailure: () => null,
  })

/** What a typed value means under a slip: words for people, and the text for a command. */
export interface SlipReading {
  /** "2700 kg/m³ (2.7 g/cm³)", or the corrected value alone when no unit says it. */
  readonly words: string
  /** "2700 kg/m^3": the digits as typed in the unit the slip means, else the corrected value. */
  readonly text: string
  /** The corrected value, in internal units. */
  readonly value: number
}

/**
 * `text` (worth `value` in internal units) read with `slip`: the same digits in the unit the slip
 * means when one does ("2700 g/cm^3" ÷ 1000 → "2700 kg/m^3"), else the corrected value.
 */
export const slipReading = (
  text: string,
  value: number,
  quantity: SlipQuantity,
  slip: Slip,
): SlipReading => {
  const corrected = value * slip.factor
  const shown = shownQuantity(corrected, quantity)
  const dimension = DIMENSION[quantity]
  const [, digits, typed] = SPLIT.exec(text) ?? []
  const size = typed === undefined ? null : unitSize(typed, dimension)
  const unit =
    digits === undefined || size === null
      ? undefined
      : unitsOf(dimension).find((u) => {
          const s = unitSize(u, dimension)
          return s !== null && Math.abs(s / size / slip.factor - 1) < 0.01
        })
  if (digits === undefined || unit === undefined)
    return { words: shown, text: commandQuantity(corrected, quantity), value: corrected }
  const meant = `${digits} ${unit}`
  const words = typedWords(meant)
  return {
    words: words === shown ? words : `${words} (${shown})`,
    text: meant,
    value: corrected,
  }
}

const times = (factor: number): string => `${formatNumber(factor)}×`

/** Several slips in words: "1000× or 25.4× too small", "1000× too small or 6.895× too large". */
export const slipsWords = (slips: readonly Slip[]): string => {
  const small = slips.filter((s) => s.factor > 1).map((s) => times(s.factor))
  const large = slips.filter((s) => s.factor < 1).map((s) => times(1 / s.factor))
  return [
    ...(small.length === 0 ? [] : [`${small.join(" or ")} too small`]),
    ...(large.length === 0 ? [] : [`${large.join(" or ")} too large`]),
  ].join(" or ")
}

/**
 * The sentence that names a slip after a value that is out of range: "2700 g/cm³ looks like 2700
 * kg/m³ (2.7 g/cm³).", "… may be 1000× or 25.4× too small.", or "" when no slip explains it.
 */
export const slipSentence = (
  text: string,
  value: number,
  quantity: SlipQuantity,
  fit: SlipFit,
): string => {
  const typed = typedWords(text)
  switch (fit.kind) {
    case "none":
      return ""
    case "one":
      return `${typed} looks like ${slipReading(text, value, quantity, fit.slip).words}.`
    case "several":
      return `${typed} may be ${slipsWords(fit.slips)}.`
  }
}
