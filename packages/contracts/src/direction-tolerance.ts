import { BEARING_SQUARE_SNAP } from "./bearing"

/*
 * Every tolerance Loadpath enforces on a direction or axis someone types, as an angle in radians.
 * An agent types what a reply printed, which is PRINTED_DIRECTION_ERROR off at worst, so each one
 * must be looser than that or a copied value can never pass (test/direction-precision.test.ts).
 * A check on a typed direction takes its tolerance from here.
 */
export const DIRECTION_INPUT_TOLERANCES = {
  "a bearing load square to its hole's axis": BEARING_SQUARE_SNAP,
} as const satisfies Readonly<Record<string, number>>
