/** Readers for CalculiX ASCII result files (.frd nodal fields, .dat printed forces and totals). */

import { vonMises } from "./math.ts"

/**
 * Fortran may drop the E for 3-digit exponents ("1.234-100"). A NaN may be written "NaN", "NAN"
 * or, by some C runtimes, "NAN(IND)": all read as NaN.
 */
export const fortranNumber = (text: string): number => {
  const t = text.trim().replace(/^-?nan(\(ind\))?$/i, "NaN")
  const fixed = /[0-9][+-][0-9]{3}$/.test(t) ? t.replace(/([0-9])([+-][0-9]{3})$/, "$1E$2") : t
  return Number(fixed)
}

export interface FrdFields {
  /** 3 per node */
  readonly displacement: Float64Array
  /** 6 per node: xx yy zz xy yz zx */
  readonly stress: Float64Array
  /** 1 per node: the equivalent plastic strain (PEEQ) when the step wrote it; null otherwise. */
  readonly plasticStrain: Float64Array | null
}

/** The step a result block belongs to: the last number of its `1PSTEP` line. */
const PSTEP_RE = /^\s*1PSTEP\s.*\s(\d+)\s*$/

/**
 * Parse the DISP, STRESS and (when written) PE blocks of an ASCII .frd file: those of `step` (1-based,
 * as ccx numbers its `*STEP`s), or with "last" whichever block came last. Node ids are 1-based and
 * map to index id - 1. Returns a message when a block is missing or a node has no value.
 */
export const parseFrd = (
  text: string,
  nodeCount: number,
  step: number | "last" = "last",
): FrdFields | string => {
  const displacement = new Float64Array(3 * nodeCount)
  const stress = new Float64Array(6 * nodeCount)
  const plastic = new Float64Array(nodeCount)
  // Per node: bit 1 when DISP has a line for it, bit 2 when STRESS has, bit 4 when PE has.
  const written = new Uint8Array(nodeCount)
  let target: { array: Float64Array; width: number; bit: number } | undefined
  const seen = new Set<string>()
  let current = 0
  let start = 0
  while (start < text.length) {
    let end = text.indexOf("\n", start)
    if (end < 0) end = text.length
    const line = text.slice(start, end)
    start = end + 1
    const header = PSTEP_RE.exec(line)
    if (header !== null) {
      current = Number(header[1])
      continue
    }
    if (line.startsWith(" -4")) {
      const name = line.slice(3).trim().split(/\s+/)[0] ?? ""
      target =
        step !== "last" && current !== step
          ? undefined
          : name === "DISP"
            ? { array: displacement, width: 3, bit: 1 }
            : name === "STRESS"
              ? { array: stress, width: 6, bit: 2 }
              : name === "PE"
                ? { array: plastic, width: 1, bit: 4 }
                : undefined
      if (target !== undefined) seen.add(name)
      continue
    }
    if (line.startsWith(" -3")) {
      target = undefined
      continue
    }
    if (target === undefined || !line.startsWith(" -1")) continue
    const id = Number.parseInt(line.slice(3, 13), 10)
    if (!(id >= 1 && id <= nodeCount)) continue
    written[id - 1] = (written[id - 1] ?? 0) | target.bit
    for (let k = 0; k < target.width; k++) {
      target.array[target.width * (id - 1) + k] = fortranNumber(
        line.slice(13 + 12 * k, 25 + 12 * k),
      )
    }
  }
  const where = step === "last" ? "" : ` for step ${step}`
  if (!seen.has("DISP") || !seen.has("STRESS")) {
    return `the .frd file has no ${seen.has("DISP") ? "STRESS" : "DISP"} block${where}`
  }
  const hasPlastic = seen.has("PE")
  const all = hasPlastic ? 7 : 3
  if (written.some((bits) => bits !== all))
    return `the .frd file is missing values for some nodes${where}`
  if (
    !displacement.every(Number.isFinite) ||
    !stress.every(Number.isFinite) ||
    !plastic.every(Number.isFinite)
  ) {
    return "the .frd file holds values that are not a number (NaN or infinite): the solution diverged"
  }
  return { displacement, stress, plasticStrain: hasPlastic ? plastic : null }
}

export interface DatResults {
  /** Total reaction force per node set name (upper case, as ccx prints it). */
  readonly totals: ReadonlyMap<string, readonly [number, number, number]>
  /** RF of every printed node (index = id - 1), from all sets. */
  readonly nodeForces: ReadonlyMap<number, readonly [number, number, number]>
  /** U of every node printed by set (index = id - 1): the connectors' plain nodes. */
  readonly nodeDisplacements: ReadonlyMap<number, readonly [number, number, number]>
  /** Per element (index = id - 1): the largest von Mises stress over its integration points. */
  readonly elementPeakVonMises: Float64Array
  /**
   * The stress tensor at each integration point: `INTEGRATION_POINTS` × 6 per element (index =
   * id - 1), points in ccx order, components xx yy zz xy yz zx like the nodal stress.
   */
  readonly integrationStress: Float64Array
}

/** The total time in a `.dat` block's title: "… for set NR1 and time  0.1000000E+01". */
const BLOCK_TIME_RE = /\band time\s+(\S+)\s*$/

/**
 * A two-step deck's `.dat` split where its first step ends. Each static step has a period of 1,
 * so ccx's total time runs to 1 in the first step and on to 2 in the second (checked on ccx
 * 2.24): every block titled with a time up to 1 is the first step's. Null when no block is (the
 * first step printed nothing, so its end cannot be read).
 */
export const splitDatSteps = (dat: string): { first: string; last: string } | null => {
  const lines = dat.split("\n")
  let firstSeen = false
  for (let i = 0; i < lines.length; i++) {
    const m = BLOCK_TIME_RE.exec(lines[i] ?? "")
    if (m === null) continue
    const time = fortranNumber(m[1] ?? "")
    if (!Number.isFinite(time)) return null
    if (time <= 1 + 1e-9) {
      firstSeen = true
      continue
    }
    return firstSeen
      ? { first: lines.slice(0, i).join("\n"), last: lines.slice(i).join("\n") }
      : null
  }
  return null
}

/**
 * The `.dat` as printed up to the end of step `step` (1-based): every block titled with a total
 * time up to `step`, since each static step has a period of 1. ccx keeps a step's print requests
 * in the steps after it, so an unload step prints the reactions and stresses again at zero load:
 * the loaded step's values are read from the text before it.
 */
export const datUpTo = (dat: string, step: number): string => {
  const lines = dat.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const m = BLOCK_TIME_RE.exec(lines[i] ?? "")
    if (m === null) continue
    if (fortranNumber(m[1] ?? "") > step + 1e-9) return lines.slice(0, i).join("\n")
  }
  return dat
}

/** C3D10 is integrated at 4 points; `*EL PRINT` prints one line per point. */
const INTEGRATION_POINTS = 4

const TOTAL_RE = /^\s*total force \(fx,fy,fz\) for set (\S+) and time/
const NODE_FORCES_RE = /^\s*forces \(fx,fy,fz\) for set \S+ and time/
const NODE_DISPLACEMENTS_RE = /^\s*displacements \(vx,vy,vz\) for set \S+ and time/
const STRESS_RE = /^\s*stresses \(elem, integ\.pnt\.,sxx,syy,szz,sxy,sxz,syz\) for set/

/**
 * Parse the printed reaction forces and integration point stresses. Returns a message when an
 * element has no stresses or a stress is not a number, so a peak is never a silent zero.
 */
export const parseDat = (text: string, elementCount: number): DatResults | string => {
  const lines = text.split("\n")
  const totals = new Map<string, readonly [number, number, number]>()
  const nodeForces = new Map<number, readonly [number, number, number]>()
  const nodeDisplacements = new Map<number, readonly [number, number, number]>()
  const peak = new Float64Array(elementCount)
  const integrationStress = new Float64Array(6 * INTEGRATION_POINTS * elementCount)
  // Per element: bit g set when integration point g + 1 was printed.
  const printed = new Uint8Array(elementCount)
  let notANumber = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    const byNode = NODE_FORCES_RE.test(line)
      ? nodeForces
      : NODE_DISPLACEMENTS_RE.test(line)
        ? nodeDisplacements
        : null
    if (byNode !== null) {
      let j = i + 1
      while (j < lines.length && (lines[j] ?? "").trim() === "") j++
      for (; j < lines.length; j++) {
        const parts = (lines[j] ?? "").trim().split(/\s+/)
        if (parts.length !== 4) break
        const [id = NaN, x = NaN, y = NaN, z = NaN] = parts.map(fortranNumber)
        byNode.set(id - 1, [x, y, z])
      }
      i = j - 1
      continue
    }
    const total = TOTAL_RE.exec(line)
    if (total !== null) {
      let j = i + 1
      while (j < lines.length && (lines[j] ?? "").trim() === "") j++
      const values = (lines[j] ?? "").trim().split(/\s+/).map(fortranNumber)
      totals.set(total[1]?.toUpperCase() ?? "", [
        values[0] ?? NaN,
        values[1] ?? NaN,
        values[2] ?? NaN,
      ])
      i = j
      continue
    }
    if (!STRESS_RE.test(line)) continue
    let j = i + 1
    while (j < lines.length && (lines[j] ?? "").trim() === "") j++
    for (; j < lines.length; j++) {
      const parts = (lines[j] ?? "").trim().split(/\s+/)
      if (parts.length !== 8) break
      const [e = NaN, g = NaN, xx = NaN, yy = NaN, zz = NaN, xy = NaN, xz = NaN, yz = NaN] =
        parts.map(fortranNumber)
      if (!(e >= 1 && e <= elementCount && g >= 1 && g <= INTEGRATION_POINTS)) continue
      const vm = vonMises(xx, yy, zz, xy, yz, xz)
      if (!Number.isFinite(vm)) notANumber = true
      printed[e - 1] = (printed[e - 1] ?? 0) | (1 << (g - 1))
      integrationStress.set([xx, yy, zz, xy, yz, xz], 6 * (INTEGRATION_POINTS * (e - 1) + g - 1))
      if (vm > (peak[e - 1] ?? 0)) peak[e - 1] = vm
    }
    i = j - 1
  }
  if (notANumber) {
    return "the .dat file holds stresses that are not a number (NaN or infinite): the solution diverged"
  }
  const missing = printed.indexOf(0)
  if (missing >= 0) return `the .dat file has no stresses for element ${missing + 1}`
  const all = (1 << INTEGRATION_POINTS) - 1
  const partial = printed.findIndex((bits) => bits !== all)
  if (partial >= 0) {
    const bits = printed[partial] ?? 0
    const point = [0, 1, 2, 3].find((g) => (bits & (1 << g)) === 0) ?? 0
    return `the .dat file has no stress for integration point ${point + 1} of element ${partial + 1}`
  }
  return { totals, nodeForces, nodeDisplacements, elementPeakVonMises: peak, integrationStress }
}
