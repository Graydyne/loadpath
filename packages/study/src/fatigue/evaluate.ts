import type { AnalysisOf } from "@loadpath/contracts"
import type { CurveUse, LifeReading } from "./curve"
import { type DutyBlock, cycleAt, dutyDamage, dutyFactor, governingNode, ratioOf } from "./assess"

/*
 * A fatigue study's numbers from a static field: the duty it must last, the governing node, its
 * life, Miner's sum and the fatigue safety factor, and the per-node fields the plots draw. Pure.
 */

/** The duty the study asks for: its blocks and the cycles required (null: none set). */
export interface Duty {
  readonly blocks: readonly DutyBlock[]
  readonly required: number | null
}

/**
 * The duty: the spectrum when one is given; else the loads cycled for the required life; else
 * one cycle, only to read a life from (nothing is judged).
 */
export const dutyOf = (analysis: AnalysisOf<"fatigue">): Duty => {
  if (analysis.blocks.length > 0) {
    const blocks = analysis.blocks.map((b) => ({
      scale: b.scale,
      ratio: ratioOf(b.cycle),
      cycles: b.cycles.value,
    }))
    return { blocks, required: blocks.reduce((n, b) => n + b.cycles, 0) }
  }
  const ratio = ratioOf(analysis.cycle)
  const minLife = analysis.criteria.minLife
  return minLife === null
    ? { blocks: [{ scale: 1, ratio, cycles: 1 }], required: null }
    : { blocks: [{ scale: 1, ratio, cycles: minLife.value }], required: minLife.value }
}

/** One block at the governing node. */
export interface BlockResult extends DutyBlock {
  readonly reading: LifeReading
  readonly damage: number
}

/** Life at the governing node, in cycles of the duty's mix. */
export type Life =
  | { readonly kind: "life"; readonly cycles: number; readonly capped: boolean }
  /** At least `cycles`: every damaging block is past the end of the data (a cap). */
  | { readonly kind: "beyond"; readonly cycles: number }
  | { readonly kind: "endless" }
  /** Fewer than `cycles`, where the data start. */
  | { readonly kind: "short"; readonly cycles: number }

export interface FatigueEvaluation {
  readonly node: number
  /** The signed equivalent stress at the study's loads, MPa. */
  readonly peak: number
  /** The worst block's cycle at the node: amplitude, mean and the curve's equivalent, MPa. */
  readonly cycle: { readonly amplitude: number; readonly mean: number; readonly equivalent: number }
  readonly blocks: readonly BlockResult[]
  readonly life: Life
  readonly required: number | null
  /** Miner's sum of the required duty; null with none required, or a life below the data. */
  readonly damage: number | null
  /** null with none required, or when the required life is past the end of the data. */
  readonly safetyFactor: number | null
  /** True when the required cycles lie past the end of the curve's data. */
  readonly requiredBeyondData: boolean
}

/** A field value stands for "no limit" (no damage) as this, like the static safety factor's cap. */
export const FACTOR_CAP = 1000

const lifeOf = (blocks: readonly BlockResult[]): Life => {
  const short = blocks.find((b) => b.reading.kind === "short")
  if (short !== undefined && short.reading.kind === "short")
    return { kind: "short", cycles: short.reading.cycles }
  const total = blocks.reduce((n, b) => n + b.cycles, 0)
  const damage = blocks.reduce((d, b) => d + b.damage, 0)
  if (damage === 0) return { kind: "endless" }
  const capped = blocks.some((b) => b.reading.kind === "beyond")
  return blocks.some((b) => b.reading.kind === "life")
    ? { kind: "life", cycles: total / damage, capped }
    : { kind: "beyond", cycles: total / damage }
}

/** The study's numbers at its governing node among `nodes` (trusted surface nodes). */
export const evaluateFatigue = (
  curve: CurveUse,
  peak: Float64Array,
  nodes: Iterable<number>,
  duty: Duty,
): FatigueEvaluation | null => {
  const governing = governingNode(curve, peak, nodes, duty.blocks)
  if (governing === null) return null
  const p = peak[governing.node] ?? 0
  const blocks: BlockResult[] = duty.blocks.map((b) => {
    const { amplitude, mean } = cycleAt(p, b)
    const reading: LifeReading = amplitude > 0 ? curve.life(amplitude, mean) : { kind: "endless" }
    const damage =
      reading.kind === "endless"
        ? 0
        : reading.kind === "short"
          ? Number.POSITIVE_INFINITY
          : b.cycles / reading.cycles
    return { ...b, reading, damage }
  })
  const worst = blocks.reduce<BlockResult | undefined>(
    (w, b) => (w === undefined || b.scale > w.scale ? b : w),
    undefined,
  )
  const at = worst === undefined ? { amplitude: 0, mean: 0 } : cycleAt(p, worst)
  const life = lifeOf(blocks)
  const requiredBeyondData = duty.required !== null && duty.required > curve.range.to
  const damage = blocks.reduce((d, b) => d + b.damage, 0)
  return {
    node: governing.node,
    peak: p,
    cycle: {
      ...at,
      equivalent: at.amplitude > 0 ? curve.equivalent(at.amplitude, at.mean) : 0,
    },
    blocks,
    life,
    required: duty.required,
    damage: duty.required === null || !Number.isFinite(damage) ? null : damage,
    safetyFactor:
      duty.required === null || requiredBeyondData
        ? null
        : Math.min(FACTOR_CAP, dutyFactor(curve, p, duty.blocks)),
    requiredBeyondData,
  }
}

/** Per node: cycles of the duty's mix to failure (Infinity: no damage), for the life plot. */
export const lifeField = (
  curve: CurveUse,
  peak: Float64Array,
  nodes: Iterable<number>,
  duty: Duty,
): Float64Array => {
  const out = new Float64Array(peak.length).fill(Number.NaN)
  const total = duty.blocks.reduce((n, b) => n + b.cycles, 0)
  for (const n of nodes) {
    const d = dutyDamage(curve, peak[n] ?? 0, duty.blocks)
    out[n] = d === 0 ? Number.POSITIVE_INFINITY : total / d
  }
  return out
}

/** Per node: the fatigue safety factor against the duty (capped), for the factor plot. */
export const factorField = (
  curve: CurveUse,
  peak: Float64Array,
  nodes: Iterable<number>,
  duty: Duty,
): Float64Array => {
  const out = new Float64Array(peak.length).fill(FACTOR_CAP)
  for (const n of nodes) out[n] = Math.min(FACTOR_CAP, dutyFactor(curve, peak[n] ?? 0, duty.blocks))
  return out
}
