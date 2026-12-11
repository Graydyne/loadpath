import { fortranNumber } from "../readers.ts"

/*
 * Readers for a heat step's result files: the `.frd` NDTEMP (temperature) and FLUX (heat flux)
 * blocks, one pair per written increment with its time, and the `.dat` heat printed at each
 * fixed-temperature set and the temperatures of the surface set (manual §7.96 and §7.98).
 */

/** The temperatures and heat flux ccx wrote for one increment. */
export interface HeatFrame {
  /** Total time, s (a steady step writes 1). */
  readonly time: number
  /** 1 per node, °C. */
  readonly temperature: Float64Array
  /** 3 per node, mW/mm², in the direction heat flows. */
  readonly flux: Float64Array
}

/** The header line before a result block: "  100CL  101 1.000000000  ...". */
const HEADER_RE = /^\s*100C\S*\s+\S+\s+(\S+)/

/**
 * Every NDTEMP and FLUX block of the `.frd` file, paired by order into frames, oldest first. A
 * node missing from a block, a value that is not a number or an unpaired block is a reason.
 */
export const parseHeatFrd = (text: string, nodeCount: number): readonly HeatFrame[] | string => {
  const temperatures: { time: number; values: Float64Array; seen: Uint8Array }[] = []
  const fluxes: { time: number; values: Float64Array; seen: Uint8Array }[] = []
  let time = NaN
  let target: { values: Float64Array; seen: Uint8Array; width: number } | undefined
  let start = 0
  while (start < text.length) {
    let end = text.indexOf("\n", start)
    if (end < 0) end = text.length
    const line = text.slice(start, end)
    start = end + 1
    const header = HEADER_RE.exec(line)
    if (header !== null) {
      time = fortranNumber(header[1] ?? "")
      continue
    }
    if (line.startsWith(" -4")) {
      const name = line.slice(3).trim().split(/\s+/)[0] ?? ""
      const width = name === "NDTEMP" ? 1 : name === "FLUX" ? 3 : 0
      if (width === 0) {
        target = undefined
        continue
      }
      const block = {
        time,
        values: new Float64Array(width * nodeCount),
        seen: new Uint8Array(nodeCount),
      }
      ;(width === 1 ? temperatures : fluxes).push(block)
      target = { ...block, width }
      continue
    }
    if (line.startsWith(" -3")) {
      target = undefined
      continue
    }
    if (target === undefined || !line.startsWith(" -1")) continue
    const id = Number.parseInt(line.slice(3, 13), 10)
    if (!(id >= 1 && id <= nodeCount)) continue
    target.seen[id - 1] = 1
    for (let k = 0; k < target.width; k++)
      target.values[target.width * (id - 1) + k] = fortranNumber(
        line.slice(13 + 12 * k, 25 + 12 * k),
      )
  }
  if (temperatures.length === 0) return "the .frd file has no temperature (NDTEMP) block"
  if (temperatures.length !== fluxes.length)
    return `the .frd file has ${temperatures.length} temperature blocks but ${fluxes.length} heat flux blocks`
  const frames: HeatFrame[] = []
  for (const [i, t] of temperatures.entries()) {
    const f = fluxes[i]
    if (f === undefined) return "a temperature block has no heat flux block"
    if (t.seen.includes(0) || f.seen.includes(0))
      return `the .frd file is missing values for some nodes at time ${t.time}`
    if (!t.values.every(Number.isFinite) || !f.values.every(Number.isFinite))
      return "the .frd file holds temperatures that are not a number: the heat solve diverged"
    frames.push({ time: t.time, temperature: t.values, flux: f.values })
  }
  return frames
}

/** What the `.dat` file printed at one time. */
export interface HeatPrint {
  readonly time: number
  /** Heat ccx printed per fixed-temperature set (upper case name), mW. */
  readonly heat: ReadonlyMap<string, number>
  /** Temperatures of the printed surface nodes (index = id − 1), °C. */
  readonly surface: ReadonlyMap<number, number>
}

const HEAT_TOTAL_RE = /^\s*total heat generation for set (\S+) and time\s+(\S+)/
const TEMPERATURES_RE = /^\s*temperatures for set (\S+) and time\s+(\S+)/

/** The heat totals and surface temperatures of each printed time, oldest first. */
export const parseHeatDat = (text: string): readonly HeatPrint[] | string => {
  const lines = text.split("\n")
  const byTime = new Map<number, { heat: Map<string, number>; surface: Map<number, number> }>()
  const at = (time: number) => {
    const known = byTime.get(time)
    if (known !== undefined) return known
    const fresh = { heat: new Map<string, number>(), surface: new Map<number, number>() }
    byTime.set(time, fresh)
    return fresh
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    const total = HEAT_TOTAL_RE.exec(line)
    if (total !== null) {
      let j = i + 1
      while (j < lines.length && (lines[j] ?? "").trim() === "") j++
      const value = fortranNumber((lines[j] ?? "").trim().split(/\s+/)[0] ?? "")
      if (!Number.isFinite(value)) return `the heat printed for set ${total[1]} is not a number`
      at(fortranNumber(total[2] ?? "")).heat.set((total[1] ?? "").toUpperCase(), value)
      i = j
      continue
    }
    const temps = TEMPERATURES_RE.exec(line)
    if (temps === null) continue
    const into = at(fortranNumber(temps[2] ?? "")).surface
    let j = i + 1
    while (j < lines.length && (lines[j] ?? "").trim() === "") j++
    for (; j < lines.length; j++) {
      const parts = (lines[j] ?? "").trim().split(/\s+/)
      if (parts.length !== 2) break
      const [id = NaN, value = NaN] = parts.map(fortranNumber)
      if (!Number.isFinite(value)) return `the temperature printed for node ${id} is not a number`
      into.set(id - 1, value)
    }
    i = j - 1
  }
  return [...byTime.entries()]
    .toSorted((a, b) => a[0] - b[0])
    .map(([time, p]) => ({ time, heat: p.heat, surface: p.surface }))
}
