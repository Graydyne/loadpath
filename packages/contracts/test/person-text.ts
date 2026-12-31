import { constants } from "node:os"
import type { StudySnapshot } from "../src"
import { absolutePaths, standardsChange, standardsLine } from "../src"

/*
 * Text a person reads (problems, plain sentences, status lines, toasts) never holds an absolute
 * path: a path is for agents (JSON fields such as `path` and `message`) and logs. A person gets
 * a file's name. `personText` gathers what the app
 * shows a person from a snapshot. Used like report/test/read.ts `selectorSyntax`.
 */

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

/** A system's error code a person was shown: "EACCES", "net::ERR_FAILED". */
const CODES = new Set([...Object.keys(constants.errno), "ENOTFOUND", "EAI_AGAIN"])
const systemCodes = (text: string): string[] =>
  (text.match(/net::\w+|\bE[A-Z0-9_]{2,}\b/g) ?? []).filter(
    (word) => word.startsWith("net::") || CODES.has(word),
  )

/** What in `text` no person should be shown: absolute paths and system error codes. */
export const notForPerson = (text: string): string[] => [
  ...absolutePaths(text),
  ...systemCodes(text),
]
