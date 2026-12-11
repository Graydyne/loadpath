/*
 * How far a known failure misses its reference, as a letter. The grade is the worst quantity's
 * error measured in multiples of its own tolerance, so a stress 8 % off (tolerance 5 %) and a
 * displacement 3.2 % off (tolerance 2 %) both grade B. A case file declares the grade it fails
 * with; every run measures it again, and a case whose grade moves (better or worse) or that now
 * passes is reported, so the published grade cannot go stale.
 */

export const GRADES = ["A", "B", "C", "D"] as const
export type Grade = (typeof GRADES)[number]

/** The largest error, in tolerances, each grade allows; D is everything beyond C, or no value. */
export const GRADE_LIMIT: { readonly [G in Exclude<Grade, "D">]: number } = {
  A: 2,
  B: 4,
  C: 10,
}

/** What each grade means, for the report. */
export const GRADE_MEANING: { readonly [G in Grade]: string } = {
  A: "within 2× its tolerance",
  B: "within 4× its tolerance",
  C: "within 10× its tolerance",
  D: "more than 10× its tolerance, or no value",
}

/**
 * The grade of a run whose worst quantity is `ratio` tolerances off; null when it is within
 * tolerance (it passes), and D when a quantity has no value (`ratio` null).
 */
export const gradeOf = (ratio: number | null): Grade | null => {
  if (ratio === null) return "D"
  if (ratio <= 1) return null
  if (ratio <= GRADE_LIMIT.A) return "A"
  if (ratio <= GRADE_LIMIT.B) return "B"
  if (ratio <= GRADE_LIMIT.C) return "C"
  return "D"
}
