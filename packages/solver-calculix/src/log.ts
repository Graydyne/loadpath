/**
 * What a CalculiX log says about a run. ccx exits 0 after many problems (an input card it could
 * not read is skipped with a warning), so the log, not the exit code, decides whether the results
 * describe the model that was written.
 */

export type LogDiagnosis =
  /**
   * Nothing wrong; `warnings` holds any other warning, one line each, for the caller to show, and
   * `untied` the slave nodes (0-based) no tie could connect.
   */
  | {
      readonly kind: "ok"
      readonly warnings: readonly string[]
      readonly untied: readonly number[]
    }
  /** ccx skipped part of the deck (a card or parameter it did not recognise): the model changed. */
  | { readonly kind: "inputIgnored"; readonly cards: readonly string[] }
  /** Elements with a nonpositive Jacobian (0-based indices). */
  | { readonly kind: "invertedElements"; readonly elements: readonly number[] }
  /** The stiffness matrix is singular. */
  | { readonly kind: "singular" }
  /** The iterative solver stopped without converging. */
  | { readonly kind: "notConverged" }
  /** A nonlinear (contact) step stopped before its load was all applied: too many cut-backs. */
  | { readonly kind: "incrementsStopped"; readonly line: string }
  /** Any other *ERROR line. */
  | { readonly kind: "error"; readonly line: string }

const SINGULAR_RE = /zero pivot|singular|nonpositive pivot|matrix is not positive/i
const INPUT_WARNING_RE = /^\*WARNING (reading|in calinput)/
const JACOBIAN_RE = /nonpositive jacobian/i
/** A tie's own warnings: a slave node with no master face, or one a support already holds. */
const TIE_WARNING_RE = /^\*WARNING in gentiedmpc/
const UNTIED_RE = /no tied MPC\s+generated for node\s+(\d+)/
/** checkconvergence.c's ways of giving up on a step (ccx 2.24). */
const STEP_STOPPED_RE =
  /increment size smaller than minimum|too many cutbacks|too many iterations needed/i
const JACOBIAN_ELEMENT_RE = /determinant in element\s+(\d+)/gi

/** A message and its indented continuation lines, up to the next blank or unindented line. */
const messages = (log: string): string[] => {
  const out: string[] = []
  let current: string[] | undefined
  for (const raw of log.split("\n")) {
    const line = raw.trim()
    const startsMessage = line.startsWith("*WARNING") || line.startsWith("*ERROR")
    if (startsMessage) {
      if (current !== undefined) out.push(current.join(" "))
      current = [line]
    } else if (current !== undefined && line !== "") {
      current.push(line)
    } else if (current !== undefined) {
      out.push(current.join(" "))
      current = undefined
    }
  }
  if (current !== undefined) out.push(current.join(" "))
  return out
}

export const diagnoseLog = (log: string): LogDiagnosis => {
  const all = messages(log)
  // First: a skipped card changes the model, which can cause every other symptom below.
  const ignored = all.filter((m) => INPUT_WARNING_RE.test(m))
  if (ignored.length > 0) return { kind: "inputIgnored", cards: ignored }
  if (JACOBIAN_RE.test(log)) {
    const elements = [...log.matchAll(JACOBIAN_ELEMENT_RE)].map((m) => Number(m[1]) - 1)
    return { kind: "invertedElements", elements: [...new Set(elements)] }
  }
  if (SINGULAR_RE.test(log)) return { kind: "singular" }
  const error = all.find((m) => m.startsWith("*ERROR"))
  if (error !== undefined) {
    if (STEP_STOPPED_RE.test(error)) return { kind: "incrementsStopped", line: error }
    return /\bPCG\b.*no convergence/i.test(error)
      ? { kind: "notConverged" }
      : { kind: "error", line: error }
  }
  return {
    kind: "ok",
    warnings: all.filter((m) => m.startsWith("*WARNING") && !TIE_WARNING_RE.test(m)),
    untied: all.flatMap((m) => {
      const node = UNTIED_RE.exec(m)?.[1]
      return node === undefined ? [] : [Number(node) - 1]
    }),
  }
}
