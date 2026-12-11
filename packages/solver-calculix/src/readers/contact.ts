import { fortranNumber } from "../readers.ts"
import type { ContactStep, Vec3 } from "../types.ts"

/*
 * Readers for what CalculiX 2.24 writes about contact (layouts recorded from the real binary in
 * the `s2s-c3d10` spike and test/fixtures/contact-*): the `.dat` statistics block per pair from
 * `*CONTACT PRINT … CF`, the `.frd` CONTACT block from `*CONTACT FILE CSTR, CDIS`, the `.sta`
 * increment table and the `.cvg` iteration table. Every reader fails closed: a missing block, a
 * value that is not a number where one must be, or a step that stopped short is a reason, never a
 * zero.
 */

/** A pair's CF block at the last time printed. */
export interface PrintedContactForce {
  readonly force: Vec3
  readonly moment: Vec3
  readonly at: Vec3
  readonly area: number
  /** Positive in tension, as CalculiX prints it; 0 for a pair open everywhere. */
  readonly normal: number
  readonly shear: number
}

/** One printed number: Fortran exponent with or without the E, or NaN. */
const NUMBER_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE]?[-+]\d+)?|[-+]?nan)$/i

const STATS_RE = /^\s*statistics for slave set (\S+), master set (\S+) and time\s+(\S+)/

/** The next non-blank line after `i` that is all numbers (or NaN), as numbers, and its index. */
const numbersAfter = (lines: readonly string[], i: number): { values: number[]; at: number } => {
  for (let j = i + 1; j < lines.length; j++) {
    const t = (lines[j] ?? "").trim()
    if (t === "") continue
    if (!t.split(/\s+/).every((w) => NUMBER_RE.test(w))) continue
    return { values: t.split(/\s+/).map(fortranNumber), at: j }
  }
  return { values: [], at: lines.length }
}

/**
 * Each pair's CF statistics at the last time it was printed, by `SLAVE/MASTER` names (upper
 * case). A pair open everywhere prints zero force and area and NaN for the normal: read as open.
 */
export const parseContactForces = (
  dat: string,
  pairs: readonly { readonly slave: string; readonly master: string }[],
): ReadonlyMap<string, PrintedContactForce> | string => {
  const lines = dat.split("\n")
  const found = new Map<string, PrintedContactForce>()
  for (let i = 0; i < lines.length; i++) {
    const m = STATS_RE.exec(lines[i] ?? "")
    if (m === null) continue
    const key = `${(m[1] ?? "").toUpperCase()}/${(m[2] ?? "").toUpperCase()}`
    // total force and moment; centre and mean normal; moment about the centre; area, normal, shear
    const total = numbersAfter(lines, i)
    const centre = numbersAfter(lines, total.at)
    const about = numbersAfter(lines, centre.at)
    const last = numbersAfter(lines, about.at)
    i = last.at
    const [fx = NaN, fy = NaN, fz = NaN, mx = NaN, my = NaN, mz = NaN] = total.values
    const [cx = NaN, cy = NaN, cz = NaN] = centre.values
    const [area = NaN, normal = NaN, shear = NaN] = last.values
    const force: Vec3 = [fx, fy, fz]
    const moment: Vec3 = [mx, my, mz]
    if (![...force, ...moment, area].every(Number.isFinite))
      return `the contact force of pair ${key} is not a number`
    const open = area === 0 && force.every((v) => v === 0)
    if (open) {
      found.set(key, { force, moment, at: [0, 0, 0], area: 0, normal: 0, shear: 0 })
      continue
    }
    if (![cx, cy, cz, normal, shear].every(Number.isFinite))
      return `the contact force of pair ${key} has a part that is not a number`
    found.set(key, { force, moment, at: [cx, cy, cz], area, normal, shear })
  }
  for (const p of pairs) {
    const key = `${p.slave.toUpperCase()}/${p.master.toUpperCase()}`
    if (!found.has(key)) return `the .dat file has no contact force for pair ${key}`
  }
  return found
}

/** Per node: COPEN, CSLIP1, CSLIP2, CPRESS, CSHEAR1, CSHEAR2 (6 per node), from the last CONTACT block. */
export interface FrdContact {
  readonly values: Float64Array
  /** 1 where the last block had a line for the node. */
  readonly written: Uint8Array
}

/** The step a result block belongs to: the last number of its `1PSTEP` line. */
const PSTEP_RE = /^\s*1PSTEP\s.*\s(\d+)\s*$/

/**
 * The last CONTACT block of an ASCII .frd, with `which: "first"` the first (a two-step deck's
 * first step's end), or the last of step `which` (1-based; the loaded step before an unload
 * step); a reason when there is none or a value is not a number.
 */
export const parseContactFrd = (
  frd: string,
  nodeCount: number,
  which: "first" | "last" | number = "last",
): FrdContact | string => {
  let values: Float64Array | null = null
  let written: Uint8Array | null = null
  let inside = false
  let blocks = 0
  let step = 0
  let start = 0
  while (start < frd.length) {
    let end = frd.indexOf("\n", start)
    if (end < 0) end = frd.length
    const line = frd.slice(start, end)
    start = end + 1
    const header = PSTEP_RE.exec(line)
    if (header !== null) {
      step = Number(header[1])
      continue
    }
    if (line.startsWith(" -4")) {
      inside =
        (line.slice(3).trim().split(/\s+/)[0] ?? "") === "CONTACT" &&
        (typeof which !== "number" || step === which)
      if (inside && which === "first" && blocks > 0) break
      if (inside) {
        blocks++
        values = new Float64Array(6 * nodeCount)
        written = new Uint8Array(nodeCount)
      }
      continue
    }
    if (line.startsWith(" -3")) {
      inside = false
      continue
    }
    if (!inside || values === null || written === null || !line.startsWith(" -1")) continue
    const id = Number.parseInt(line.slice(3, 13), 10)
    if (!(id >= 1 && id <= nodeCount)) continue
    written[id - 1] = 1
    for (let k = 0; k < 6; k++)
      values[6 * (id - 1) + k] = fortranNumber(line.slice(13 + 12 * k, 25 + 12 * k))
  }
  if (values === null || written === null) return "the .frd file has no CONTACT block"
  if (!values.every(Number.isFinite))
    return "the .frd file's contact values are not all numbers: the contact solve diverged"
  return { values, written }
}

/**
 * Each step's increments from the `.sta` table (STEP INC ATT ITRS TOT TIME STEP TIME INC TIME):
 * one line per attempt; an attempt that did not converge has its ATT marked "U" ("2U") and is
 * cut back, the others are the converged increments.
 */
export const parseSta = (sta: string, steps: number): readonly ContactStep[] | string => {
  const out = Array.from({ length: steps }, () => ({ increments: 0, cutbacks: 0, reached: 0 }))
  for (const line of sta.split("\n")) {
    const parts = line.trim().split(/\s+/)
    if (parts.length !== 7 || !/^\d+$/.test(parts[0] ?? "")) continue
    const [stepText = "", , att = "", , , timeText = ""] = parts
    const step = Number(stepText)
    const stepTime = fortranNumber(timeText)
    const s = out[step - 1]
    if (s === undefined || !Number.isFinite(stepTime) || !/^\d+U?$/.test(att))
      return `the .sta file has a line it cannot read: "${line.trim()}"`
    if (att.endsWith("U")) {
      s.cutbacks++
      continue
    }
    s.increments++
    s.reached = Math.max(s.reached, stepTime)
  }
  return out
}

/** The contact element counts of the last increment's iterations, oldest first (`.cvg`). */
export const parseCvgCounts = (cvg: string): readonly number[] => {
  const rows = cvg
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length >= 6 && /^\d+$/.test(p[0] ?? ""))
    .map((p) => p.map(Number))
  const last = rows.at(-1)
  if (last === undefined) return []
  const [step, inc, att] = last
  return rows.filter((r) => r[0] === step && r[1] === inc && r[2] === att).map((r) => r[4] ?? 0)
}
