import type { MeshStudyQuantity, MeshStudyQuantityName } from "@loadpath/contracts"
import { type MeshStudyFinding, meshQuantityMessage, meshUnavailableMessage } from "@loadpath/text"

/*
 * The Grid Convergence Index on three meshes (Roache 1994), in the five steps of Celik et al.,
 * "Procedure for estimation and reporting of uncertainty due to discretization in CFD
 * applications", J. Fluids Eng. 130 (2008) 078001. `celik` is the paper's computation as printed;
 * `meshStudyOf` adds Loadpath's rules for when the numbers support a band (spec 33, §3.3).
 * docs/RESULTS-METHOD.md, "Mesh independence (three meshes)", explains both.
 */

/** C3D10 is quadratic: stress converges as h² for a smooth solution (Strang and Fix 1973). */
export const FORMAL_ORDER = 2
/** Roache's factor of safety for three or more meshes with an observed order. */
export const GCI_SAFETY_FACTOR = 1.25
/**
 * Re-meshing noise: unstructured tetrahedral meshes are not nested, so the same size field gives
 * slightly different peaks. Changes at or below this share of the value are noise.
 */
export const NOISE_FLOOR = 0.005
/** The observed order must lie in [LOW, HIGH] × the formal order to count as asymptotic. */
const ASYMPTOTIC_LOW = 0.5
const ASYMPTOTIC_HIGH = 1.5
const MAX_ITERATIONS = 50
const ORDER_TOLERANCE = 1e-6

export type Three = readonly [number, number, number]

/** Celik et al.'s steps 3 to 5 on values and sizes given finest first. */
export interface CelikResult {
  /** Apparent order p; null when the fixed-point iteration did not settle. */
  readonly order: number | null
  /** s = sign(ε₃₂ / ε₂₁): −1 is oscillatory convergence. */
  readonly sign: 1 | -1
  readonly r21: number
  readonly r32: number
  /** φ_ext²¹ = (r₂₁^p φ₁ − φ₂) / (r₂₁^p − 1). */
  readonly extrapolated: number | null
  /** e_a²¹ = |(φ₁ − φ₂) / φ₁|. */
  readonly approximateError: number
  /** e_ext²¹ = |(φ_ext − φ₁) / φ_ext|. */
  readonly extrapolatedError: number | null
  /** GCI_fine²¹ = 1.25 e_a²¹ / (r₂₁^p − 1), with the observed p. */
  readonly gci: number | null
}

/**
 * The observed order by fixed-point iteration of
 * p = |ln|ε₃₂/ε₂₁| + q(p)| / ln r₂₁, q(p) = ln((r₂₁^p − s) / (r₃₂^p − s)), from q = 0.
 */
const observedOrder = (ratio: number, r21: number, r32: number, s: 1 | -1): number | null => {
  const lnRatio = Math.log(Math.abs(ratio))
  let p = Math.abs(lnRatio) / Math.log(r21)
  for (let i = 0; i < MAX_ITERATIONS; i++) {
    const q = Math.log((r21 ** p - s) / (r32 ** p - s))
    const next = Math.abs(lnRatio + q) / Math.log(r21)
    if (!Number.isFinite(next)) return null
    if (Math.abs(next - p) <= ORDER_TOLERANCE) return next
    p = next
  }
  return null
}

/**
 * The paper's computation, nothing more: no rule about whether the result is a band. Needs
 * h₁ < h₂ < h₃ and two non-zero changes (the paper's procedure "does not work" otherwise).
 */
export const celik = (values: Three, h: Three): CelikResult | null => {
  const [f1, f2, f3] = values
  const e21 = f2 - f1
  const e32 = f3 - f2
  if (e21 === 0 || e32 === 0 || f1 === 0 || !(h[0] < h[1] && h[1] < h[2])) return null
  const r21 = h[1] / h[0]
  const r32 = h[2] / h[1]
  const s = e32 / e21 < 0 ? -1 : 1
  const order = observedOrder(e32 / e21, r21, r32, s)
  const approximateError = Math.abs((f1 - f2) / f1)
  if (order === null || order === 0)
    return {
      order,
      sign: s,
      r21,
      r32,
      extrapolated: null,
      approximateError,
      extrapolatedError: null,
      gci: null,
    }
  const rp = r21 ** order
  const extrapolated = (rp * f1 - f2) / (rp - 1)
  return {
    order,
    sign: s,
    r21,
    r32,
    extrapolated,
    approximateError,
    extrapolatedError: Math.abs((extrapolated - f1) / extrapolated),
    gci: (GCI_SAFETY_FACTOR * approximateError) / (rp - 1),
  }
}

/** GCI on the fine mesh with order `p`, and Roache's asymptotic ratio GCI₃₂ / (r₂₁^p GCI₂₁). */
const gciAt = (values: Three, r21: number, r32: number, p: number) => {
  const [f1, f2, f3] = values
  const gci21 = (GCI_SAFETY_FACTOR * Math.abs((f1 - f2) / f1)) / (r21 ** p - 1)
  const gci32 = (GCI_SAFETY_FACTOR * Math.abs((f2 - f3) / f2)) / (r32 ** p - 1)
  return { gci: gci21, asymptoticRatio: gci21 > 0 ? gci32 / (r21 ** p * gci21) : null }
}

/** How three values are judged, before words are put to them. */
export type Classified =
  | { readonly finding: Exclude<MeshStudyFinding, { kind: "band" }>; readonly order: number | null }
  | {
      readonly finding: Extract<MeshStudyFinding, { kind: "band" }>
      readonly extrapolated: number
      readonly asymptoticRatio: number | null
    }

/**
 * Loadpath's rules on Celik's computation (spec 33 §3.3), the first that applies deciding: within
 * noise, oscillating, diverging, too slow, too fast, else a band using min(p, formal order).
 */
export const classify = (values: Three, h: Three, formal = FORMAL_ORDER): Classified => {
  const [f1, f2, f3] = values
  const change21 = Math.abs((f2 - f1) / f1)
  const change32 = Math.abs((f3 - f2) / f2)
  if (change21 <= NOISE_FLOOR && change32 <= NOISE_FLOOR)
    return { finding: { kind: "independent", changes: [change21, change32] }, order: null }
  const e21 = f2 - f1
  const e32 = f3 - f2
  if (e21 === 0) return { finding: { kind: "fast", order: null }, order: null }
  if (e32 / e21 < 0) {
    const spread = (Math.max(f1, f2, f3) - Math.min(f1, f2, f3)) / Math.abs(f1)
    return { finding: { kind: "oscillating", spread }, order: null }
  }
  // Judged on the changes alone, as the meshes are made with one ratio (1.5) for both steps. The
  // measured ratios differ by the mesher's slack, and testing against them (as p → 0, ε₃₂/ε₂₁ →
  // ln r₃₂ / ln r₂₁) let a singular edge's steady rise read as converging on the L-bracket.
  if (Math.abs(e32) <= Math.abs(e21)) return { finding: { kind: "diverging" }, order: null }
  const result = celik(values, h)
  const p = result?.order ?? null
  if (result === null || p === null) return { finding: { kind: "diverging" }, order: null }
  if (p < ASYMPTOTIC_LOW * formal) return { finding: { kind: "slow", order: p, formal }, order: p }
  if (p > ASYMPTOTIC_HIGH * formal) return { finding: { kind: "fast", order: p }, order: p }
  const used = Math.min(p, formal)
  const { gci, asymptoticRatio } = gciAt(values, result.r21, result.r32, used)
  const rp = result.r21 ** used
  const half = gci * Math.abs(f1)
  return {
    finding: { kind: "band", interval: [f1 - half, f1 + half], gci, order: p },
    extrapolated: (rp * f1 - f2) / (rp - 1),
    asymptoticRatio,
  }
}

/** The status of each finding without a band. */
const STATUS_OF = {
  independent: "independent",
  oscillating: "oscillating",
  diverging: "diverging",
  slow: "notAsymptotic",
  fast: "notAsymptotic",
} as const

/** One quantity of a mesh study from its values and effective sizes, finest first. */
export const meshStudyOf = (input: {
  readonly quantity: MeshStudyQuantityName
  readonly values: Three
  readonly h: Three
}): MeshStudyQuantity => {
  const { quantity, values, h } = input
  const judged = classify(values, h)
  const message = meshQuantityMessage(quantity, values, judged.finding)
  if ("extrapolated" in judged) {
    const { finding } = judged
    return {
      quantity,
      status: "band",
      values,
      order: finding.order,
      gci: finding.gci,
      extrapolated: judged.extrapolated,
      interval: finding.interval,
      asymptoticRatio: judged.asymptoticRatio,
      message,
    }
  }
  return {
    quantity,
    status: STATUS_OF[judged.finding.kind],
    values,
    order: judged.order,
    gci: null,
    extrapolated: null,
    interval: null,
    asymptoticRatio: null,
    message,
  }
}

/**
 * The safety factor from the peak stress's study: yield / peak on each mesh, so its relative band
 * is the peak's and its interval yield / (peak × (1 ± GCI)). Never converged on its own.
 */
export const safetyFactorStudyOf = (
  vonMises: MeshStudyQuantity,
  yieldStrength: number,
): MeshStudyQuantity => {
  if (vonMises.status === "unavailable") return { ...vonMises, quantity: "safetyFactor" }
  const sf = (v: number) => yieldStrength / v
  const [p1, p2, p3] = vonMises.values
  const values: Three = [sf(p1), sf(p2), sf(p3)]
  if (vonMises.status === "band") {
    const interval: readonly [number, number] = [
      yieldStrength / (p1 * (1 + vonMises.gci)),
      yieldStrength / (p1 * (1 - vonMises.gci)),
    ]
    return {
      ...vonMises,
      quantity: "safetyFactor",
      values,
      extrapolated: sf(vonMises.extrapolated),
      interval: [interval[0], interval[1]],
      message: meshQuantityMessage("safetyFactor", values, {
        kind: "band",
        interval,
        gci: vonMises.gci,
        order: vonMises.order,
      }),
    }
  }
  // The peak's finding, said of the safety factor with its own values.
  return {
    ...vonMises,
    quantity: "safetyFactor",
    values,
    message: meshQuantityMessage("safetyFactor", values, findingOf(vonMises, values)),
  }
}

/** The finding behind a quantity without a band, recovered for its words from `values`. */
const findingOf = (
  q: Exclude<MeshStudyQuantity, { status: "band" | "unavailable" }>,
  values: Three,
): MeshStudyFinding => {
  const [f1, f2, f3] = values
  switch (q.status) {
    case "independent":
      return { kind: "independent", changes: [Math.abs((f2 - f1) / f1), Math.abs((f3 - f2) / f2)] }
    case "oscillating":
      return {
        kind: "oscillating",
        spread: (Math.max(f1, f2, f3) - Math.min(f1, f2, f3)) / Math.abs(f1),
      }
    case "diverging":
      return { kind: "diverging" }
    case "notAsymptotic":
      return q.order !== null && q.order < ASYMPTOTIC_LOW * FORMAL_ORDER
        ? { kind: "slow", order: q.order, formal: FORMAL_ORDER }
        : { kind: "fast", order: q.order }
  }
}

/** A quantity no three values could be read for. */
export const unavailableQuantity = (
  quantity: MeshStudyQuantityName,
  why: string,
  values: readonly number[] = [],
): MeshStudyQuantity => ({
  quantity,
  status: "unavailable",
  values: [...values],
  order: null,
  gci: null,
  extrapolated: null,
  interval: null,
  asymptoticRatio: null,
  message: meshUnavailableMessage(quantity, why),
})
