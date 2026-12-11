import type { Cycle } from "@loadpath/contracts"
import type { CurveUse, LifeReading } from "./curve"

/*
 * Life and damage over the part's stress field, for proportional loading: every block scales the
 * one static solve, so each node's cycle follows from its signed equivalent stress at the study's
 * loads. Damage adds over blocks by the Palmgren–Miner rule (A. Palmgren, VDI-Z 68 (1924) 339–341;
 * M. A. Miner, J. Appl. Mech. 12 (1945) A159–A164). Pure: the server hands in the static fields.
 */

/** One block of the duty: the loads times `scale` at the peak, R, and how many cycles. */
export interface DutyBlock {
  readonly scale: number
  readonly ratio: number
  readonly cycles: number
}

/** R = Smin / Smax of a cycle setting. */
export const ratioOf = (cycle: Cycle): number =>
  cycle.kind === "reversed" ? -1 : cycle.kind === "zeroBased" ? 0 : cycle.ratio

/**
 * The amplitude and mean of a block's cycle at a node whose signed equivalent stress is `peak`
 * at the study's loads. A compressive mean is not credited (taken as zero), as Shigley §6-14
 * does: the amplitude alone is judged.
 */
export const cycleAt = (
  peak: number,
  block: Pick<DutyBlock, "scale" | "ratio">,
): { amplitude: number; mean: number } => {
  const max = block.scale * peak
  const min = block.ratio * max
  return { amplitude: Math.abs(max - min) / 2, mean: Math.max(0, (max + min) / 2) }
}

/**
 * A reading's damage for `cycles` cycles: within the data, cycles / life; beyond them, cycles /
 * where they end, the most it can be (a cap, never an extrapolation); endless, none; short,
 * unbounded.
 */
export const damageOf = (reading: LifeReading, cycles: number): number =>
  reading.kind === "endless"
    ? 0
    : reading.kind === "short"
      ? Number.POSITIVE_INFINITY
      : cycles / reading.cycles

/** Miner's sum at a node for the duty with every load times `factor`. */
export const dutyDamage = (
  curve: CurveUse,
  peak: number,
  duty: readonly DutyBlock[],
  factor = 1,
): number => {
  let sum = 0
  for (const block of duty) {
    const { amplitude, mean } = cycleAt(factor * peak, block)
    if (amplitude <= 0) continue
    sum += damageOf(curve.life(amplitude, mean), block.cycles)
  }
  return sum
}

/** Halvings of the bracket around the factor: 2⁻⁶⁰ of it, far below any number reported. */
const BISECTIONS = 60
const FACTOR_LO = 1e-6
const FACTOR_HI = 1e6

/**
 * The factor every load can be multiplied by while Miner's sum stays at most 1: the fatigue
 * safety factor against the duty. Linear-in-load models (Goodman, Soderberg, the handbook fits)
 * and Gerber's parabola alike, since it is found by bisection on the damage.
 */
export const dutyFactor = (curve: CurveUse, peak: number, duty: readonly DutyBlock[]): number => {
  if (dutyDamage(curve, peak, duty, FACTOR_HI) <= 1) return FACTOR_HI
  let lo = FACTOR_LO
  let hi = FACTOR_HI
  for (let i = 0; i < BISECTIONS; i++) {
    const mid = Math.sqrt(lo * hi)
    if (dutyDamage(curve, peak, duty, mid) <= 1) lo = mid
    else hi = mid
  }
  return lo
}

/** The governing node: the most damage; where none does any, the largest equivalent amplitude. */
export const governingNode = (
  curve: CurveUse,
  peak: Float64Array,
  nodes: Iterable<number>,
  duty: readonly DutyBlock[],
): { node: number; damage: number } | null => {
  let best: { node: number; damage: number; severity: number } | null = null
  const [first] = duty
  for (const n of nodes) {
    const p = peak[n] ?? 0
    const damage = dutyDamage(curve, p, duty)
    const { amplitude, mean } = first === undefined ? { amplitude: 0, mean: 0 } : cycleAt(p, first)
    const severity = amplitude > 0 ? curve.equivalent(amplitude, mean) : 0
    if (
      best === null ||
      damage > best.damage ||
      (damage === best.damage && severity > best.severity)
    )
      best = { node: n, damage, severity }
  }
  return best === null ? null : { node: best.node, damage: best.damage }
}
