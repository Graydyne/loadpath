/**
 * Readers for the result files of CalculiX's eigenvalue steps, `*FREQUENCY` and `*BUCKLE`: the
 * tables ccx prints to the .dat file (writeev.f, effectivemodalmass.f, writebv.f) and the
 * displacement block it writes to the .frd file for each mode.
 */

import { fortranNumber } from "../readers.ts"
import type { Vec3 } from "../types.ts"

/** One mode's displacement, 3 per node, as ccx wrote it, and the value its block header carries. */
export interface FrdMode {
  /** The block header's value: the frequency (Hz, cycles per time) or the buckling factor. */
  readonly value: number
  readonly shape: Float64Array
}

/**
 * Every DISP block of an .frd file in order, each with the value of the `100CL` header line
 * before it. Returns a message when a block misses a node or holds a value that is not a number.
 */
export const parseFrdModes = (text: string, nodeCount: number): FrdMode[] | string => {
  const modes: FrdMode[] = []
  let header = NaN
  let current: { value: number; shape: Float64Array; written: Uint8Array } | undefined
  const close = (): string | null => {
    if (current === undefined) return null
    if (current.written.includes(0))
      return `mode ${modes.length + 1} in the .frd file is missing values for some nodes`
    if (!current.shape.every(Number.isFinite))
      return `mode ${modes.length + 1} in the .frd file holds values that are not a number`
    modes.push({ value: current.value, shape: current.shape })
    current = undefined
    return null
  }
  for (const line of text.split("\n")) {
    if (line.startsWith("  100C")) {
      // Fixed columns (frd format, record 100C): the value is E12.5 in columns 13 to 24.
      header = fortranNumber(line.slice(12, 24))
      continue
    }
    if (line.startsWith(" -4")) {
      const name = line.slice(3).trim().split(/\s+/)[0] ?? ""
      if (name === "DISP")
        current = {
          value: header,
          shape: new Float64Array(3 * nodeCount),
          written: new Uint8Array(nodeCount),
        }
      continue
    }
    if (line.startsWith(" -3")) {
      const failure = close()
      if (failure !== null) return failure
      continue
    }
    if (current === undefined || !line.startsWith(" -1")) continue
    const id = Number.parseInt(line.slice(3, 13), 10)
    if (!(id >= 1 && id <= nodeCount)) continue
    current.written[id - 1] = 1
    for (let k = 0; k < 3; k++)
      current.shape[3 * (id - 1) + k] = fortranNumber(line.slice(13 + 12 * k, 25 + 12 * k))
  }
  const failure = close()
  return failure ?? modes
}

/**
 * The rows of the table under `title`: the run of lines that start with a mode number. Header
 * and blank lines come before it; the first other line after it (a blank, "TOTAL") ends it.
 */
const tableRows = (lines: readonly string[], title: string): number[][] | null => {
  const start = lines.findIndex((l) => l.includes(title))
  if (start < 0) return null
  const rows: number[][] = []
  for (let i = start + 1; i < lines.length; i++) {
    const fields = (lines[i] ?? "").trim().split(/\s+/)
    if (/^\d+$/.test(fields[0] ?? "")) rows.push(fields.map(fortranNumber))
    else if (rows.length > 0) break
  }
  return rows
}

/** The first row of numbers after `title` (the one-line "total effective mass" table). */
const firstNumbers = (lines: readonly string[], title: string): number[] | null => {
  const start = lines.findIndex((l) => l.includes(title))
  if (start < 0) return null
  for (let i = start + 1; i < lines.length; i++) {
    const fields = (lines[i] ?? "").trim().split(/\s+/)
    const numbers = fields.map(fortranNumber)
    if (fields[0] !== "" && numbers.every(Number.isFinite)) return numbers
  }
  return null
}

const EIGENVALUES = "E I G E N V A L U E   O U T P U T"
const EFFECTIVE_MASS = "E F F E C T I V E   M O D A L   M A S S"
const TOTAL_MASS = "T O T A L   E F F E C T I V E   M A S S"
const BUCKLING_FACTORS = "B U C K L I N G   F A C T O R   O U T P U T"

/** A `*FREQUENCY` step's printed tables. */
export interface FrequencyTables {
  /** Per mode, in order: the eigenvalue ω² (rad²/s²) and the effective modal mass along x, y, z. */
  readonly modes: readonly { readonly eigenvalue: number; readonly effectiveMass: Vec3 }[]
  /** The mass the effective masses are fractions of, along x, y, z (tonne). */
  readonly totalMass: Vec3
}

/** Parse a `*FREQUENCY` step's .dat; a message when a table is missing or does not line up. */
export const parseFrequencyDat = (text: string): FrequencyTables | string => {
  const lines = text.split("\n")
  const eigen = tableRows(lines, EIGENVALUES)
  if (eigen === null || eigen.length === 0) return "the .dat file has no eigenvalue table"
  const mass = tableRows(lines, EFFECTIVE_MASS)
  if (mass === null) return "the .dat file has no effective modal mass table"
  const total = firstNumbers(lines, TOTAL_MASS)
  if (total === null || total.length < 3) return "the .dat file has no total effective mass"
  // With a range, ccx prints only the eigenvalues inside it, under their own mode numbers, but
  // the effective mass of every mode it found: match them by mode number.
  const massOf = new Map(mass.map((m) => [m[0], m]))
  const modes = eigen.map((row) => {
    const m = massOf.get(row[0]) ?? []
    return {
      eigenvalue: row[1] ?? NaN,
      effectiveMass: [m[1] ?? NaN, m[2] ?? NaN, m[3] ?? NaN] as Vec3,
    }
  })
  const numbers = [...modes.flatMap((m) => [m.eigenvalue, ...m.effectiveMass]), ...total]
  if (!numbers.every(Number.isFinite))
    return "the .dat file holds eigenvalues that are not a number"
  return { modes, totalMass: [total[0] ?? NaN, total[1] ?? NaN, total[2] ?? NaN] }
}

/** Parse a `*BUCKLE` step's .dat: the buckling factors in the order ccx printed them. */
export const parseBuckleDat = (text: string): number[] | string => {
  const rows = tableRows(text.split("\n"), BUCKLING_FACTORS)
  if (rows === null || rows.length === 0) return "the .dat file has no buckling factor table"
  const factors = rows.map((r) => r[1] ?? NaN)
  return factors.every(Number.isFinite)
    ? factors
    : "the .dat file holds buckling factors that are not a number"
}

/** Frequency, Hz, of an eigenvalue ω²; a slightly negative one (a rigid motion) reads as 0. */
export const frequencyOf = (eigenvalue: number): number =>
  Math.sqrt(Math.max(eigenvalue, 0)) / (2 * Math.PI)

/** Whether the .frd header value and the .dat value are the same number, to print precision. */
export const sameValue = (frd: number, dat: number): boolean =>
  Math.abs(frd - dat) <= 1e-5 * Math.max(Math.abs(frd), Math.abs(dat), 1e-6)

/** The shape scaled so its largest nodal displacement is 1 (sign kept); a zero shape stays zero. */
export const unitShape = (shape: Float64Array): Float64Array => {
  let largest = 0
  for (let i = 0; i < shape.length; i += 3)
    largest = Math.max(largest, Math.hypot(shape[i] ?? 0, shape[i + 1] ?? 0, shape[i + 2] ?? 0))
  return largest === 0 ? shape : shape.map((x) => x / largest)
}
