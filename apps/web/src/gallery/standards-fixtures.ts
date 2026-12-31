import { type ResultSummary, parseStandards } from "@loadpath/contracts"
import { VERDICT_WORD, concluded } from "@loadpath/study"
import { Result } from "effect"
import type { StudySnapshot } from "@/protocol"
import type { Check } from "./fixtures"

/*
 * Company standards as a study in a folder with loadpath.standards.json sees them, for the
 * gallery: the rules in force, and a result judged against them as the session judges one.
 */

const STANDARDS_FILE = "/Users/maya/Work/northbeam/loadpath.standards.json"

const RULES = Result.getOrThrow(
  parseStandards(
    JSON.stringify({
      name: "Northbeam Engineering standards",
      version: "3",
      minimumSafetyFactor: { default: 2 },
      materials: {
        company: [
          {
            id: "nb-6061-t6-plate",
            name: "6061-T6 plate (NB-M-12)",
            E: "68.9 GPa",
            nu: 0.33,
            density: "2.70 g/cm^3",
            yield: "240 MPa",
            source: "Northbeam material spec NB-M-12 rev C, table 2",
          },
        ],
        forbid: ["pla"],
      },
      require: { meshConvergence: true },
      report: { company: "Northbeam Engineering", documentPrefix: "NB-FEA-", checkedBy: true },
    }),
    STANDARDS_FILE,
  ),
)

const STAMP = {
  name: RULES.name,
  version: RULES.version,
  fingerprint: "5d41402abc4b2a76b9719d911017c592ae2e5b2f1c7e0e6a5a1f0b0d6c2e9f31",
}

export const STANDARDS_APPLIED: StudySnapshot["standards"] = {
  inForce: { state: "applied", path: STANDARDS_FILE, chosen: false, rules: RULES, stamp: STAMP },
  changed: null,
}

export const STANDARDS_BROKEN: StudySnapshot["standards"] = (() => {
  const parsed = parseStandards(
    JSON.stringify({
      name: "Northbeam Engineering standards",
      version: "3",
      minimumSafetyFactor: { default: "two" },
    }),
    STANDARDS_FILE,
  )
  if (Result.isSuccess(parsed)) throw new Error("the broken standards file decoded")
  const { error, field, plain } = parsed.failure
  return {
    inForce: {
      state: "error",
      path: STANDARDS_FILE,
      chosen: false,
      message: error.message,
      field,
      plain,
      fix: error.fix,
    },
    changed: null,
  }
})()

/** A mesh-convergence study the standards require and the run lacks. */
export const STANDARD_CHECK: Check = {
  id: "standard",
  status: "warn",
  message:
    "Northbeam Engineering standards v3 require a mesh-independence check before a result is trusted. Check mesh independence to meet it.",
}

/**
 * `snap` with its result judged against STANDARDS_APPLIED: departures listed, and a capping one
 * turning "holds" into "holds, below company standard".
 */
export function underStandards(
  snap: StudySnapshot,
  judged: {
    readonly deviations: readonly string[]
    readonly capped: boolean
    readonly check?: Check
  },
): StudySnapshot {
  const results = snap.results
  if (results === null) return { ...snap, standards: STANDARDS_APPLIED }
  const s = results.summary
  const word = VERDICT_WORD.holds ?? "Holds"
  const checks = judged.check === undefined ? s.quality.checks : [...s.quality.checks, judged.check]
  const final = concluded(
    judged.capped
      ? {
          ...s.verdict,
          outcome: "belowStandard",
          pass: false,
          headline: `${VERDICT_WORD.belowStandard ?? ""}${s.verdict.headline.slice(word.length)}`,
          notes: [...judged.deviations, ...s.verdict.notes],
        }
      : s.verdict,
    checks,
  )
  const summary: ResultSummary = {
    ...s,
    verdict: final.verdict,
    quality: final.quality,
    standards: {
      state: "applied",
      stamp: STAMP,
      deviations: [...judged.deviations],
      blocking: judged.capped ? [...judged.deviations] : [],
      before: {
        status: s.status,
        outcome: s.verdict.outcome,
        headline: s.verdict.headline,
        pass: s.verdict.pass,
        notes: s.verdict.notes,
        badge: s.quality.badge,
      },
    },
  }
  return { ...snap, standards: STANDARDS_APPLIED, results: { ...results, summary } }
}
