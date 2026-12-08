/*
 * Safety factor from a stress: yield / von Mises, capped, since an unstressed point's would be
 * infinite. The one formula: the server's fields and probes and the web app's fixtures all call it.
 */

/** Largest safety factor reported or stored in a field. */
export const SAFETY_FACTOR_CAP = 1000

/** yield / von Mises (both MPa), capped at SAFETY_FACTOR_CAP; the cap where nothing is stressed. */
export const safetyFactorOf = (yieldStrength: number, vonMises: number): number =>
  vonMises > 0 ? Math.min(yieldStrength / vonMises, SAFETY_FACTOR_CAP) : SAFETY_FACTOR_CAP
