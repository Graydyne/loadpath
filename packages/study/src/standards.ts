import {
  type AnalysisSettings,
  type AnalysisTable,
  type AppliedStandards,
  type Problem,
  type ResultSummary,
  type StandardsInForce,
  type SummaryStandards,
  type SummaryTable,
  type StandardTrust,
  REPORT_UNITS_WRITTEN,
  minimumWords,
  REPORT_UNIT_WORDS,
  STANDARD_FACTOR_CRITERION,
  companyMinimum,
  formatFactor,
  formatNumber,
  isFactorKind,
  matchAnalysis,
  matchSummary,
  staticResultsOf,
  standardsTitle,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { VERDICT_PASS, VERDICT_WORD, badgeOf } from "./verdict"
import type { Material, Study } from "./model"

/*
 * Company standards (loadpath.standards.json) applied to a study: the target a study without one
 * is judged by, the problems a study shows while it departs from them, and a result judged
 * against them. Pure and browser-safe; the session decides which standards are in force.
 */

type Badge = ResultSummary["quality"]["badge"]
type Check = ResultSummary["quality"]["checks"][number]

/** What the factor criterion is called in words, per criterion key. */
const FACTOR_WORDS = {
  targetSafetyFactor: "safety factor",
  minLoadFactor: "buckling load factor",
} as const

/** The study's own factor criterion (null when it sets none), for the types standards judge. */
const OWN_FACTOR: AnalysisTable<number | null> = {
  static: (a) => a.criteria.targetSafetyFactor,
  thermalStress: (a) => a.criteria.targetSafetyFactor,
  buckling: (a) => a.criteria.minLoadFactor,
  modal: () => null,
  thermal: () => null,
  transientThermal: () => null,
  fatigue: (a) => a.criteria.targetSafetyFactor,
}

/** The settings with `min` as the factor criterion when the study sets none. */
const DEFAULTED: AnalysisTable<(min: number) => AnalysisSettings> = {
  static: (a) => (min) =>
    a.criteria.targetSafetyFactor === null
      ? { ...a, criteria: { ...a.criteria, targetSafetyFactor: min } }
      : a,
  thermalStress: (a) => (min) =>
    a.criteria.targetSafetyFactor === null
      ? { ...a, criteria: { ...a.criteria, targetSafetyFactor: min } }
      : a,
  buckling: (a) => (min) =>
    a.criteria.minLoadFactor === null
      ? { ...a, criteria: { ...a.criteria, minLoadFactor: min } }
      : a,
  modal: (a) => () => a,
  thermal: (a) => () => a,
  transientThermal: (a) => () => a,
  fatigue: (a) => (min) =>
    a.criteria.targetSafetyFactor === null
      ? { ...a, criteria: { ...a.criteria, targetSafetyFactor: min } }
      : a,
}

/** The factor a result is judged on: the trusted minimum safety factor, or the first load factor. */
const RESULT_FACTOR: SummaryTable<number | null> = {
  static: (s) => s.peaks.safetyFactor.min,
  thermalStress: (s) => staticResultsOf(s)?.peaks.safetyFactor.min ?? null,
  buckling: (s) => s.factors[0]?.factor ?? null,
  modal: () => null,
  thermal: () => null,
  transientThermal: () => null,
  fatigue: (s) => s.safetyFactor,
}

/** A company minimum as written in a rule: "2.0", "3.0", "1.25". */

const criterionOf = (type: AnalysisSettings["type"]): keyof typeof FACTOR_WORDS | null =>
  isFactorKind(type) ? STANDARD_FACTOR_CRITERION[type] : null

/**
 * The study as its run is judged: the company's minimum as the target when the study sets none.
 * The session solves this; the study itself (and its file) keeps its own criteria.
 */
export const withStandardTargets = (study: Study, inForce: StandardsInForce): Study => {
  if (inForce.state !== "applied") return study
  const min = companyMinimum(inForce.rules, study.analysis.type)
  return min === null
    ? study
    : { ...study, analysis: matchAnalysis(study.analysis, DEFAULTED)(min) }
}

/** Every material the study uses, each once: the default and each body's own. */
const materialsOf = (study: Study): readonly Material[] => {
  const all = [study.materials.default, ...study.materials.bodies.map((b) => b.material)]
  return all.filter((m, i): m is Material => m !== null && all.indexOf(m) === i)
}

const forbiddenOf = (study: Study, standards: AppliedStandards): readonly Material[] => {
  const forbid = new Set<string>(standards.rules.materials?.forbid ?? [])
  return materialsOf(study).filter((m) => m.id !== null && forbid.has(m.id))
}

/** The names of the company's materials, for a fix: "6061-T6 plate (NB-M-12) or 17-4PH H1150". */
const companyChoices = (standards: AppliedStandards): string | null => {
  const names = (standards.rules.materials?.company ?? []).map((m) => m.name)
  return names.length === 0 ? null : listWords(names.slice(0, 3), "or")
}

/** Where the study departs from the standards before it is run: one warning each. */
export const standardsProblems = (study: Study, inForce: StandardsInForce): Problem[] => {
  if (inForce.state === "none") return []
  if (inForce.state === "error")
    return [
      {
        code: "StandardsFileInvalid",
        severity: "warning",
        message: inForce.plain,
        fix: inForce.fix,
      },
    ]
  const title = standardsTitle(inForce.stamp)
  const problems: Problem[] = []
  const criterion = criterionOf(study.analysis.type)
  const min = companyMinimum(inForce.rules, study.analysis.type)
  const own = matchAnalysis(study.analysis, OWN_FACTOR)
  if (criterion !== null && min !== null && own !== null && own < min) {
    const words = FACTOR_WORDS[criterion]
    problems.push({
      code: "BelowCompanyMinimum",
      severity: "warning",
      message: `Below your company's minimum ${words} of ${minimumWords(min)} (${title}): the target is ${formatNumber(own)}.`,
      fix: `Raise the target to ${minimumWords(min)}. Kept lower, the verdict says the study is below the company standard.`,
      command: { cmd: "study.set", [criterion]: min },
    })
  }
  for (const m of forbiddenOf(study, inForce)) {
    const choices = companyChoices(inForce)
    problems.push({
      code: "MaterialNotAllowed",
      severity: "warning",
      message: `${title} do not allow ${m.properties.name}.`,
      fix:
        choices === null
          ? "Choose another material."
          : `Choose another material, such as the company's ${choices}.`,
    })
  }
  const max = inForce.rules.mesh?.maxElementSize
  const size = study.mesh.size
  if (max !== undefined && size.preset === null && size.size.value > max.value) {
    problems.push({
      code: "MeshCoarserThanStandard",
      severity: "warning",
      message: `The mesh size ${size.size.text} is coarser than ${title} allow (at most ${max.text}).`,
      fix: `Set the mesh size to ${max.text} or finer.`,
      command: { cmd: "mesh.set", size: max.text },
    })
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// A result judged against the standards

/** The summary as the solver wrote it: any earlier judging taken back. */
export const unjudged = (summary: ResultSummary): ResultSummary => {
  const judged = summary.standards
  if (judged === undefined) return summary
  const { standards: _, ...rest } = summary
  if (judged.state === "error") return rest
  const { before } = judged
  return {
    ...rest,
    status: before.status,
    verdict: {
      ...summary.verdict,
      outcome: before.outcome,
      headline: before.headline,
      pass: before.pass,
      notes: before.notes,
    },
    quality: {
      badge: before.badge,
      checks: summary.quality.checks.filter((c) => c.id !== "standard"),
    },
  }
}

const TRUST_OF: { readonly [K in Badge]: StandardTrust | "not trusted" } = {
  green: "trusted",
  amber: "trusted with caveats",
  red: "not trusted",
}
const TRUST_RANK: { readonly [K in StandardTrust | "not trusted"]: number } = {
  trusted: 2,
  "trusted with caveats": 1,
  "not trusted": 0,
}

interface Deviation {
  readonly text: string
  /** Whether it keeps the verdict from "holds". */
  readonly caps: boolean
}

/** Whether the run has a mesh-convergence study (study.converge) behind it. */
const hasMeshStudy = (summary: ResultSummary): boolean =>
  "meshStudy" in summary && summary.meshStudy !== undefined

/**
 * `summary` judged against the standards in force for `study` (the study as set, not the targets
 * it was solved with): departures listed, a missing required check capping trust, and a verdict
 * that holds only as "holds, below company standard" while any departure stands. Judging an
 * already judged summary starts again from the solver's words, so it can be done any number of
 * times.
 */
export const judgeSummary = (
  summary: ResultSummary,
  study: Study,
  inForce: StandardsInForce,
): ResultSummary => {
  const base = unjudged(summary)
  if (inForce.state === "none") return base
  if (inForce.state === "error") {
    const standards: SummaryStandards = {
      state: "error",
      message: inForce.plain,
    }
    return { ...base, standards }
  }
  const title = standardsTitle(inForce.stamp)
  const { rules } = inForce
  const refused = base.status === "refused"
  const deviations: Deviation[] = []
  const notes: string[] = []

  const criterion = criterionOf(study.analysis.type)
  const min = companyMinimum(rules, study.analysis.type)
  const own = matchAnalysis(study.analysis, OWN_FACTOR)
  const value = matchSummary(base, RESULT_FACTOR)
  if (criterion !== null && min !== null) {
    const words = FACTOR_WORDS[criterion]
    if (own === null) notes.push(`Target ${words} ${minimumWords(min)} from ${title}.`)
    else if (own < min) {
      const below = value !== null && value < min
      deviations.push({
        caps: below,
        text: below
          ? `The ${words} ${formatFactor(value)} is below the minimum of ${minimumWords(min)} in ${title}; the study's target is ${formatNumber(own)}.`
          : `The study's target ${words} of ${formatNumber(own)} is below the minimum of ${minimumWords(min)} in ${title}; the result meets the minimum anyway.`,
      })
    }
  }
  for (const m of forbiddenOf(study, inForce))
    deviations.push({ caps: true, text: `${m.properties.name} is not allowed by ${title}.` })
  const max = rules.mesh?.maxElementSize
  if (max !== undefined && !refused && base.mesh.size > max.value * (1 + 1e-9))
    deviations.push({
      caps: true,
      text: `The mesh used ${formatNumber(base.mesh.size, 3)} mm elements; ${title} allow at most ${max.text}.`,
    })

  const checks: Check[] = [...base.quality.checks]
  if (rules.require?.meshConvergence === true && !refused && !hasMeshStudy(base))
    checks.push({
      id: "standard",
      status: "warn",
      message: `${title} require a mesh-independence check before a result is trusted. Check mesh independence to meet it.`,
    })
  const badge: Badge = refused ? base.quality.badge : worse(base.quality.badge, badgeOf(checks))
  const trust = rules.require?.trust
  if (trust !== undefined && !refused && TRUST_RANK[TRUST_OF[badge]] < TRUST_RANK[trust])
    deviations.push({
      caps: true,
      text: `The result is ${TRUST_OF[badge]}; ${title} require ${trust} results.`,
    })
  const units = rules.report?.units
  if (units !== undefined && !units.includes(REPORT_UNITS_WRITTEN))
    deviations.push({
      caps: false,
      text: `Results are in ${REPORT_UNIT_WORDS[REPORT_UNITS_WRITTEN]}; ${title} ask for ${listWords(
        units.map((u) => REPORT_UNIT_WORDS[u]),
        "or",
      )}.`,
    })

  const blocking = deviations.filter((d) => d.caps).map((d) => d.text)
  // Any pass, not only "holds": a part that yields locally within its limit passes too.
  const capped = VERDICT_PASS[base.verdict.outcome] === true && blocking.length > 0
  const outcome = capped ? "belowStandard" : base.verdict.outcome
  const word = VERDICT_WORD[base.verdict.outcome] ?? ""
  const headline = capped
    ? `${VERDICT_WORD.belowStandard ?? ""}${base.verdict.headline.slice(word.length)}`
    : base.verdict.headline
  const standards: SummaryStandards = {
    state: "applied",
    stamp: inForce.stamp,
    deviations: deviations.map((d) => d.text),
    blocking,
    before: {
      status: base.status,
      outcome: base.verdict.outcome,
      headline: base.verdict.headline,
      pass: base.verdict.pass,
      notes: base.verdict.notes,
      badge: base.quality.badge,
    },
  }
  return {
    ...base,
    status: refused ? base.status : badge === "green" ? base.status : "warning",
    verdict: {
      ...base.verdict,
      outcome,
      headline,
      pass: VERDICT_PASS[outcome],
      notes: [...blocking, ...base.verdict.notes, ...notes],
    },
    quality: { badge, checks },
    standards,
  }
}

const BADGE_RANK: { readonly [K in Badge]: number } = { green: 0, amber: 1, red: 2 }
const worse = (a: Badge, b: Badge): Badge => (BADGE_RANK[a] >= BADGE_RANK[b] ? a : b)

/** Whether a result was judged against other standards than those in force now. */
export const standardsMoved = (summary: ResultSummary, inForce: StandardsInForce): boolean => {
  const judged = summary.standards
  const was =
    judged === undefined ? null : judged.state === "error" ? "error" : judged.stamp.fingerprint
  const now =
    inForce.state === "none"
      ? null
      : inForce.state === "error"
        ? "error"
        : inForce.stamp.fingerprint
  return was !== now
}

/** A library material the standards allow, for pickers: the forbidden ones left out. */
export const allowedMaterialIds = <Id extends string>(
  ids: readonly Id[],
  inForce: StandardsInForce,
): readonly Id[] => {
  if (inForce.state !== "applied") return ids
  const forbid = new Set<string>(inForce.rules.materials?.forbid ?? [])
  return ids.filter((id) => !forbid.has(id))
}
