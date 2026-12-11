import { formatCount, formatFactor, formatGrowth, formatNumber } from "./format"
import {
  type ComparedQuantity,
  type ResultSummary,
  type RunBrief,
  type RunComparison,
  type VerdictOutcome,
  staticResultsOf,
} from "./results"

/*
 * Two runs compared, in one wording: results.compare, results.summary's `compared`, the app's
 * compare view and the side-by-side picture all print what this builds.
 */

/** A run as a comparison names it. */
export const runBrief = (summary: ResultSummary, finishedAt: string): RunBrief => {
  const r = staticResultsOf(summary)
  return {
    finishedAt,
    outcome: summary.verdict.outcome,
    headline: summary.verdict.headline,
    safetyFactor: r?.peaks.safetyFactor.min ?? null,
    vonMises: r?.peaks.vonMises.value ?? null,
    displacement: r?.peaks.displacement.value ?? null,
    nodes: summary.mesh.nodes,
    elements: summary.mesh.elements,
  }
}

/** Each compared number: its name, how it prints, and its unit. */
const QUANTITIES: {
  readonly [Q in ComparedQuantity]: {
    readonly name: string
    readonly value: (v: number) => string
    readonly unit: string
  }
} = {
  safetyFactor: { name: "safety factor", value: formatFactor, unit: "" },
  vonMises: { name: "peak stress", value: (v) => formatNumber(v), unit: " MPa" },
  displacement: { name: "peak displacement", value: (v) => formatNumber(v), unit: " mm" },
}

/** The verdict's verb as a word on its own: "Holds", "Fails". */
export const OUTCOME_WORDS: { readonly [O in VerdictOutcome]: string } = {
  holds: "Holds",
  belowStandard: "Holds, below company standard",
  fails: "Fails",
  yields: "Yields",
  yieldsLocally: "Yields locally",
  buckles: "Buckles",
  unchecked: "No verdict",
  refused: "Refused",
}

/** "peak stress 180 → 120 MPa (−33%)": one number of each run, and the change. */
export const changeText = (quantity: ComparedQuantity, from: number, to: number): string => {
  const q = QUANTITIES[quantity]
  const pct = from === 0 ? null : ((to - from) / Math.abs(from)) * 100
  const change = pct === null ? "" : ` (${formatGrowth(pct)})`
  return `${q.name} ${q.value(from)} → ${q.value(to)}${q.unit}${change}`
}

/**
 * Whether the two runs' fields can be subtracted node by node: "same" mesh; "different" meshes;
 * the previous run's fields "dropped" to save memory; or a run with "no-fields" (it was refused).
 */
export type MeshMatch = "same" | "different" | "dropped" | "no-fields"

const differenceReason = (
  match: MeshMatch,
  previous: RunBrief,
  current: RunBrief,
): string | null => {
  switch (match) {
    case "same":
      return null
    case "different":
      return previous.nodes === current.nodes
        ? "The two runs have different meshes, so their values cannot be subtracted node by node. Compare them side by side."
        : `The two runs have different meshes (${formatCount(previous.nodes)} and ${formatCount(current.nodes)} nodes), so their values cannot be subtracted node by node. Compare them side by side.`
    case "dropped":
      return "The previous run's result fields were not kept, to save memory; only its numbers were. Run both again to see them side by side."
    case "no-fields":
      return "One of the runs was refused and has no result fields to subtract."
  }
}

/** The last run (`current`) against the run before it (`previous`). */
export const compareRunBriefs = (
  previous: RunBrief,
  current: RunBrief,
  { sameSetup, mesh }: { readonly sameSetup: boolean; readonly mesh: MeshMatch },
): RunComparison => {
  const changes = (["safetyFactor", "vonMises", "displacement"] as const).flatMap((quantity) => {
    const from = previous[quantity]
    const to = current[quantity]
    if (from === null || to === null) return []
    return [
      {
        quantity,
        from,
        to,
        changePct: from === 0 ? null : ((to - from) / Math.abs(from)) * 100,
        text: changeText(quantity, from, to),
      },
    ]
  })
  const verdict =
    previous.outcome === current.outcome
      ? `${OUTCOME_WORDS[current.outcome]} in both runs`
      : `${OUTCOME_WORDS[previous.outcome]} before, ${OUTCOME_WORDS[current.outcome].toLowerCase()} now`
  const numbers = changes.map((c) => c.text).join(", ")
  const setup = sameSetup ? " The setup is the same in both." : ""
  return {
    previous,
    current,
    changes,
    sentence: `${verdict}${numbers === "" ? "." : `: ${numbers}.`}${setup}`,
    sameSetup,
    sameMesh: mesh === "same",
    differenceUnavailable: differenceReason(mesh, previous, current),
  }
}

/** What a compare pane says under its run: "Previous run: Holds, safety factor 2.1". */
export const runCaption = (label: "Previous run" | "This run", brief: RunBrief): string => {
  const peak =
    brief.safetyFactor !== null
      ? `, safety factor ${formatFactor(brief.safetyFactor)}`
      : brief.vonMises !== null
        ? `, peak stress ${formatNumber(brief.vonMises)} MPa`
        : ""
  return `${label}: ${OUTCOME_WORDS[brief.outcome]}${peak}`
}
