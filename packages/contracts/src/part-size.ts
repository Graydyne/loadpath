import { formatNumber } from "./format"
import { type DeclaredUnit, LENGTH_UNITS, type LengthUnit, MM_PER_UNIT } from "./length-units"
import { SLIPS } from "./material-ranges"
import { convert } from "./unit-table"

/**
 * The bounding-box diagonals, mm, outside which a part's size is more likely a units mistake than
 * a real part (spec 51 G1, decision S3). A judgement, not from a source: a watch gear is a few mm
 * and a machine frame a few metres. Outside them import warns and goes on; it never refuses.
 */
export const PLAUSIBLE_PART_DIAGONAL = { min: 1, max: 20_000 } as const

const UNIT_WORDS: Readonly<Record<LengthUnit, string>> = {
  mm: "millimetres",
  cm: "centimetres",
  m: "metres",
  in: "inches",
  ft: "feet",
}

export const unitWords = (unit: LengthUnit): string => UNIT_WORDS[unit]

/** A length as people say it: "182 mm", "1.25 m". */
export const lengthText = (mm: number): string =>
  mm >= 1000
    ? `${formatNumber(convert("length", mm, "mm", "m"), 3)} m`
    : `${formatNumber(mm, 3)} mm`

const plausible = (diagonal: number): boolean =>
  diagonal >= PLAUSIBLE_PART_DIAGONAL.min && diagonal <= PLAUSIBLE_PART_DIAGONAL.max

/** A length slip of the table (×1000, ×25.4, ×10 and their inverses), within rounding. */
const isSlip = (factor: number): boolean =>
  SLIPS.length.some((s) => Math.abs(s.factor / factor - 1) < 1e-6)

/** A part whose size is outside the plausible band: what to say, and the units that explain it. */
export interface PartSizeFinding {
  readonly message: string
  /** Units that, read instead of the declared one, bring the part into the band by one slip. */
  readonly readAs: readonly LengthUnit[]
}

const listWords = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1] ?? ""}`

/**
 * G1: the part's size, when its bounding-box `diagonal` (mm, as read) is outside the band, with
 * the unit the file declares and the units that would fit. A file that names no unit was read as
 * mm; one in a unit Loadpath does not convert ("other") offers no reading. `declared` is
 * undefined for geometry whose unit was not read (a part imported before it was).
 */
export const partSizeFinding = (
  diagonal: number,
  declared: DeclaredUnit | undefined,
): PartSizeFinding | null => {
  if (plausible(diagonal)) return null
  const size = `The part is ${lengthText(diagonal)} across`
  if (declared === "other")
    return {
      message: `${size}, and the file is in a length unit Loadpath does not read. Export it again in mm.`,
      readAs: [],
    }
  const from = declared ?? "mm"
  const readAs = LENGTH_UNITS.filter((u) => {
    const factor = MM_PER_UNIT[u] / MM_PER_UNIT[from]
    return u !== from && isSlip(factor) && plausible(diagonal * factor)
  })
  const says =
    declared === undefined
      ? ""
      : declared === null
        ? ", and the file does not name its length unit, so it was read in millimetres"
        : `, and the file says its lengths are in ${unitWords(declared)}`
  const [only] = readAs
  const fits =
    readAs.length === 0
      ? "Check the unit the part was exported in."
      : readAs.length === 1 && only !== undefined
        ? `If it is a ${lengthText(diagonal * (MM_PER_UNIT[only] / MM_PER_UNIT[from]))} part, re-import it with lengths read as ${unitWords(only)}.`
        : `If its lengths are really in ${listWords(readAs.map(unitWords))}, re-import it reading them so.`
  return { message: `${size}${says}. ${fits}`, readAs }
}
