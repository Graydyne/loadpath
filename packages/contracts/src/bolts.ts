/*
 * Metric bolt sizes and property classes a bolt connector takes
 * (docs/specs/assemblies/08-bolt-connector.md). The dimension and strength tables (ISO 261,
 * ISO 898-1, ISO 4017/4032) are spec 08's, checked against the standards before they ship.
 */
export const BOLT_SIZES = ["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M16", "M20", "M24"] as const
export type BoltSize = (typeof BOLT_SIZES)[number]

export const BOLT_GRADES = ["8.8", "10.9", "12.9", "A2-70"] as const
export type BoltGrade = (typeof BOLT_GRADES)[number]
