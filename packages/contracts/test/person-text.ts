import type { StudySnapshot } from "../src"
import { standardsChange, standardsLine } from "../src"

/*
 * Text a person reads (problems, plain sentences, status lines, toasts) never holds an absolute
 * path: a path is for agents (JSON fields such as `path` and `message`) and logs. A person gets
 * a file's name. `absolutePaths` finds what slipped through; `personText` gathers what the app
 * shows a person from a snapshot. Used like report/test/read.ts `selectorSyntax`.
 */

/**
 * Absolute paths in `text`, in order: "/private/tmp/x/y", "/Users/maya/Work", "C:\Work\x". A
 * unit ("N/mm^2", "g/cm^3") or a URL ("https://…/a") is not one.
 */
export const absolutePaths = (text: string): string[] =>
  [...text.matchAll(/(?<![\w.~/:])\/[\w.@-]+(?:\/[\w.@-]*)+|\b[A-Za-z]:\\[^\s"']+/g)].map(
    // A sentence's full stop or comma after the path is not part of it.
    (m) => m[0].replace(/[.,;:]+$/, ""),
  )

/** Everything in a snapshot the app shows a person in words, each with where it came from. */
const personText = (snap: StudySnapshot): ReadonlyArray<readonly [string, string]> => {
  const out: Array<readonly [string, string]> = []
  const add = (where: string, text: string | null | undefined) => {
    if (text !== null && text !== undefined) out.push([where, text])
  }
  for (const p of snap.problems) {
    add(`problem ${p.code}`, p.message)
    add(`problem ${p.code} fix`, p.fix)
  }
  for (const item of snap.items) add(`item ${item.id}`, item.plain)
  add("resultsNote", snap.resultsNote)
  add("results staleReason", snap.results?.staleReason)
  const judged = snap.results?.summary.standards
  if (judged?.state === "error") add("results standards", judged.message)
  const inForce = snap.standards.inForce
  add("standards line", standardsLine(inForce))
  add("standards changed", standardsChange(null, inForce) ?? snap.standards.changed)
  if (inForce.state === "error") {
    add("standards plain", inForce.plain)
    add("standards fix", inForce.fix)
  }
  return out
}

/** The person-facing text in `snap` that holds an absolute path: where, and the path. */
export const pathsShownToPerson = (snap: StudySnapshot): string[] =>
  personText(snap).flatMap(([where, text]) => absolutePaths(text).map((p) => `${where}: ${p}`))
