import { formatNumber } from "./format"
import { convert } from "./unit-table"
/*
 * Metric bolt sizes and property classes a bolt connector takes
 * (docs/specs/assemblies/08-bolt-connector.md). Every number is a value of a public standard, and
 * every row says which: no value is taken from another program's library. The tables are mapped
 * types, so a size or class without a row does not compile, and a test fails on a row without
 * its source (test/bolts.test.ts).
 */
export const BOLT_SIZES = ["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M16", "M20", "M24"] as const
export type BoltSize = (typeof BOLT_SIZES)[number]

export const BOLT_GRADES = ["8.8", "10.9", "12.9", "A2-70"] as const
export type BoltGrade = (typeof BOLT_GRADES)[number]

/** One metric coarse-thread size: its dimensions and where they come from. mm and mm². */
export interface BoltSizeRow {
  /** Nominal diameter. */
  readonly d: number
  /** Coarse pitch. */
  readonly pitch: number
  /** Width across flats of the hex head and the hex nut. */
  readonly acrossFlats: number
  /** Nominal tensile stress area A_s, as the standard tabulates it. */
  readonly stressArea: number
  /** Clearance hole diameters: fine, medium and coarse series. */
  readonly clearance: { readonly fine: number; readonly medium: number; readonly coarse: number }
  readonly source: string
}

const SIZE_SOURCE =
  "ISO 261 (coarse pitch), ISO 898-1:2013 Table 4 (nominal stress area A_s), ISO 4017 and ISO 4032 (width across flats s), ISO 273:1979 (clearance holes, fine, medium and coarse series)"

const size = (
  d: number,
  pitch: number,
  acrossFlats: number,
  stressArea: number,
  fine: number,
  medium: number,
  coarse: number,
): BoltSizeRow => ({
  d,
  pitch,
  acrossFlats,
  stressArea,
  clearance: { fine, medium, coarse },
  source: SIZE_SOURCE,
})

export const BOLT_SIZE: { readonly [S in BoltSize]: BoltSizeRow } = {
  M3: size(3, 0.5, 5.5, 5.03, 3.2, 3.4, 3.6),
  M4: size(4, 0.7, 7, 8.78, 4.3, 4.5, 4.8),
  M5: size(5, 0.8, 8, 14.2, 5.3, 5.5, 5.8),
  M6: size(6, 1, 10, 20.1, 6.4, 6.6, 7),
  M8: size(8, 1.25, 13, 36.6, 8.4, 9, 10),
  M10: size(10, 1.5, 16, 58, 10.5, 11, 12),
  M12: size(12, 1.75, 18, 84.3, 13, 13.5, 14.5),
  M16: size(16, 2, 24, 157, 17, 17.5, 18.5),
  M20: size(20, 2.5, 30, 245, 21, 22, 24),
  M24: size(24, 3, 36, 353, 25, 26, 28),
}

/**
 * The stress area from ISO 898-1's formula, A_s = π/4 ((d₂ + d₃)/2)², with d₂ = d − 0.649519 p and
 * d₃ = d − 1.226869 p (so (d₂ + d₃)/2 = d − 0.938194 p). mm².
 */
export const stressAreaOf = (d: number, pitch: number): number =>
  (Math.PI / 4) * (d - 0.938194 * pitch) ** 2

/** The diameter of a round bar with the stress area, mm: the d_s of the bending stress. */
export const stressDiameter = (s: BoltSize): number =>
  Math.sqrt((4 * BOLT_SIZE[s].stressArea) / Math.PI)

/** Strength of a property class at a size, MPa, with the material's elastic constants. */
export interface BoltStrength {
  /** Young's modulus and Poisson's ratio of the bolt, MPa. */
  readonly E: number
  readonly nu: number
  /** The stress a bolt's safety factor is judged against, MPa. */
  readonly limit: number
  /** What `limit` is, in words: "proof stress" or "stress at 0.2% permanent strain". */
  readonly limitIs: string
  /** Minimum tensile strength, MPa. */
  readonly tensile: number
  readonly source: string
}

export interface BoltGradeRow {
  /** Strength at a nominal diameter d, mm (8.8 changes above 16 mm). */
  readonly at: (d: number) => BoltStrength
  /** The class in words for a sentence: "property class 8.8". */
  readonly words: string
}

const STEEL_ELASTIC =
  "E = 210,000 MPa and ν = 0.3 from EN 1993-1-1 §3.2.6 (structural steel; ISO 898-1 states no elastic constants)"

const PROOF = "proof stress"

export const BOLT_GRADE: { readonly [G in BoltGrade]: BoltGradeRow } = {
  "8.8": {
    words: "property class 8.8",
    at: (d) =>
      d <= 16
        ? {
            E: 210_000,
            nu: 0.3,
            limit: 580,
            limitIs: PROOF,
            tensile: 800,
            source: `ISO 898-1:2013 Table 3, class 8.8, d ≤ 16 mm: proof stress S_p 580 MPa, R_m min 800 MPa. ${STEEL_ELASTIC}`,
          }
        : {
            E: 210_000,
            nu: 0.3,
            limit: 600,
            limitIs: PROOF,
            tensile: 830,
            source: `ISO 898-1:2013 Table 3, class 8.8, d > 16 mm: proof stress S_p 600 MPa, R_m min 830 MPa. ${STEEL_ELASTIC}`,
          },
  },
  "10.9": {
    words: "property class 10.9",
    at: () => ({
      E: 210_000,
      nu: 0.3,
      limit: 830,
      limitIs: PROOF,
      tensile: 1040,
      source: `ISO 898-1:2013 Table 3, class 10.9: proof stress S_p 830 MPa, R_m min 1040 MPa. ${STEEL_ELASTIC}`,
    }),
  },
  "12.9": {
    words: "property class 12.9",
    at: () => ({
      E: 210_000,
      nu: 0.3,
      limit: 970,
      limitIs: PROOF,
      tensile: 1220,
      source: `ISO 898-1:2013 Table 3, class 12.9: proof stress S_p 970 MPa, R_m min 1220 MPa. ${STEEL_ELASTIC}`,
    }),
  },
  "A2-70": {
    words: "stainless A2-70",
    at: () => ({
      E: 200_000,
      nu: 0.3,
      limit: 450,
      limitIs: "stress at 0.2% permanent strain",
      tensile: 700,
      source:
        "ISO 3506-1:2009 Table 3, austenitic A2, property class 70, d ≤ 24 mm: R_p0.2 min 450 MPa, R_m min 700 MPa (ISO 3506-1 gives no proof stress, so R_p0.2 is the limit). E = 200,000 MPa and ν = 0.3 from EN 1993-1-4 §2.1 (physical properties of austenitic stainless steel).",
    }),
  },
}

/**
 * The most a bolt of this size and class may be tightened to, N: its stress area times the class's
 * limit (ISO 898-1's proof stress; R_p0.2 for A2-70). A preload above it is refused (assemblies
 * spec 09 §3, PRD decision 1).
 */
export const proofLoad = (bolt: BoltSize, grade: BoltGrade): number =>
  BOLT_SIZE[bolt].stressArea * BOLT_GRADE[grade].at(BOLT_SIZE[bolt].d).limit

/** What a preload is bounded by, in words: "the M6 8.8 proof load of 11.7 kN". */
export const proofLoadWords = (bolt: BoltSize, grade: BoltGrade): string => {
  const strength = BOLT_GRADE[grade].at(BOLT_SIZE[bolt].d)
  const kN = convert("force", proofLoad(bolt, grade), "N", "kN")
  const name = strength.limitIs === PROOF ? "proof load" : "load at its 0.2% stress"
  return `the ${bolt} ${grade} ${name} of ${formatNumber(kN, 3)} kN`
}

/** What the head and nut bear on: an annulus out to this share of the width across flats. */
export const BEARING_SHARE = 0.45

/**
 * The sizes a hole of diameter `hole` takes as a clearance hole: larger than the bolt, no larger
 * than ISO 273's coarse series (a larger hole needs a washer, which Loadpath does not model).
 * Largest first.
 */
export const sizesForHole = (hole: number): readonly BoltSize[] =>
  BOLT_SIZES.filter((s) => {
    const row = BOLT_SIZE[s]
    return hole > row.d && hole <= row.clearance.coarse + 1e-6
  }).toReversed()
