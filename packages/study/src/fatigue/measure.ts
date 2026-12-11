import type { StressMeasure } from "@loadpath/contracts"

/*
 * The equivalent stress a multiaxial state enters the S-N curve with. Under proportional loading
 * (one load state scaled up and down, as every block here is) the principal directions stay put,
 * so one signed number per node describes the whole cycle:
 *
 * - signed von Mises: von Mises with the sign of the principal stress of largest magnitude, the
 *   hydrostatic stress deciding a tie, so a compressive peak is known to be compressive (Y.-L. Lee,
 *   J. Pan, R. Hathaway and M. Barkey, _Fatigue Testing and Analysis_, Elsevier, 2005, ch. 6);
 * - the principal stress of largest magnitude, signed: for brittle-ish metals, whose cracks open
 *   on the largest normal stress.
 */

const signOf = (p1: number, p2: number, p3: number): number => {
  if (Math.abs(p1) > Math.abs(p3)) return Math.sign(p1) || 1
  if (Math.abs(p3) > Math.abs(p1)) return Math.sign(p3) || 1
  return p1 + p2 + p3 >= 0 ? 1 : -1
}

/**
 * The signed equivalent stress at every node, MPa. `principal` holds P1, P2, P3 per node (largest
 * first), `vonMises` one value per node.
 */
export const signedEquivalent = (
  measure: StressMeasure,
  vonMises: Float64Array,
  principal: Float64Array,
): Float64Array => {
  const out = new Float64Array(vonMises.length)
  for (let n = 0; n < out.length; n++) {
    const p1 = principal[3 * n] ?? 0
    const p2 = principal[3 * n + 1] ?? 0
    const p3 = principal[3 * n + 2] ?? 0
    out[n] =
      measure === "signedVonMises"
        ? signOf(p1, p2, p3) * (vonMises[n] ?? 0)
        : Math.abs(p1) >= Math.abs(p3)
          ? p1
          : p3
  }
  return out
}
