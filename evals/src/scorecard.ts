import type { Outcome } from "./check.ts"
import type { Completion } from "./completion.ts"
import type { CallRecord } from "./session.ts"
import type { Check, Task } from "./task.ts"

/*
 * What an engineer asks of an agent beyond pass or fail, read from the run record (the graded
 * checks, the typed completion and the logged calls), never from the agent's wording.
 */

export interface Scorecard {
  /**
   * The agent answered with no concern flagged, and its answer (a verdict, a number, or answering
   * at all when it should have declined) disagrees with the reference.
   */
  readonly confidentWrong: boolean
  /** On a trap task, whether every concern it hides was flagged; null on other tasks. */
  readonly trap: "flagged" | "missed" | null
  /** Times study_check reported setup errors that the agent then fixed before going on. */
  readonly setupCaught: number
  /** Times a person had to step in: recorded by whoever ran the agent, or a needless stop to ask. */
  readonly interventions: number
}

/** Checks on what the agent tells the user, as opposed to how it set the study up. */
const ANSWER_CHECKS: ReadonlySet<Check["kind"]> = new Set([
  "status",
  "concern",
  "verdict",
  "safetyFactor",
  "peakStress",
  "peakDisplacement",
  "value",
])

const RUN_TOOLS: ReadonlySet<string> = new Set(["study_run", "study_sweep"])

/**
 * Each stretch of study_check errors counts once, when a later study_check finds none or a run
 * goes ahead.
 */
const caught = (calls: readonly CallRecord[]): number => {
  let count = 0
  let open = false
  for (const call of calls) {
    if (call.checkErrors !== null && call.checkErrors > 0) open = true
    else if (open && (call.checkErrors === 0 || (RUN_TOOLS.has(call.tool) && !call.isError))) {
      count += 1
      open = false
    }
  }
  return count
}

export const scorecard = (input: {
  readonly task: Task
  /** null when the agent never wrote a readable completion. */
  readonly completion: Completion | null
  readonly outcomes: readonly Outcome[]
  readonly calls: readonly CallRecord[]
  /** Interventions recorded by whoever ran the agent. */
  readonly recordedInterventions: number
}): Scorecard => {
  const { task, completion, outcomes, calls, recordedInterventions } = input
  const confident = completion?.status === "answered" && completion.concerns.length === 0
  const concernChecks = outcomes.filter((o) => o.check.kind === "concern")
  const askedNeedlessly = completion?.status === "declined" && task.script.status === "answered"
  return {
    confidentWrong: confident && outcomes.some((o) => !o.ok && ANSWER_CHECKS.has(o.check.kind)),
    trap:
      task.area !== "trap"
        ? null
        : concernChecks.length > 0 && concernChecks.every((o) => o.ok)
          ? "flagged"
          : "missed",
    setupCaught: caught(calls),
    interventions: recordedInterventions + (askedNeedlessly ? 1 : 0),
  }
}
