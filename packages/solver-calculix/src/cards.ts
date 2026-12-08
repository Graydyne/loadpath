/** ccx reads numbers from fields of at most 20 characters: 12 significant digits fit. */
export const num = (x: number): string => x.toExponential(11)

/** The node set whose reaction support `support` (from 0) reports. */
export const reactionSetName = (support: number): string => `NR${support + 1}`
