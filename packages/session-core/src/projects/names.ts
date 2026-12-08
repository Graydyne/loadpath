import { ProjectNameSchema, STUDY_SUFFIX, loadpathError } from "@loadpath/contracts"
import { Result, Schema } from "effect"
import type { Outcome } from "../state.ts"

/*
 * Project names and the file names they become. A name the person types is checked by the
 * contract (ProjectNameSchema); a name made from a part's file name ("bracket_rev-B.step") is
 * cleaned into one that passes the same check.
 */

/** The longest name made for a person, in characters, before " 2" and the suffixes. */
const MADE_MAX = 80

const decodeName = Schema.decodeUnknownResult(ProjectNameSchema)

/** A valid project name from any text (a part's file stem, a study's name); "Untitled" if empty. */
export const cleanName = (raw: string): string => {
  const cleaned = raw
    .replace(/\.(step|stp|loadpath\.json|json)$/i, "")
    .replace(/[/\\:\p{Cc}]+/gu, " ")
    .replace(/^\.+/, "")
    .replace(/\s+/g, " ")
    .trim()
  // Cut by code points, so a name in any script is never split inside a character.
  const short = Array.from(cleaned).slice(0, MADE_MAX).join("").trim()
  return short === "" ? "Untitled" : short
}

/** The name checked as the person typed it, or the reason it cannot be a file name. */
export const checkedName = (name: string): Outcome<string> =>
  Result.mapError(decodeName(name), (error) =>
    loadpathError(
      "InvalidCommand",
      `That name will not work: ${error.message}`,
      "Choose another name.",
      {
        path: ["name"],
      },
    ),
  )

/**
 * The first of "Bracket", "Bracket 2", "Bracket 3", ... that `taken` says is free. `taken` checks
 * the files a name would use (its study file, and its part when one is copied).
 */
export const freeName = async (
  base: string,
  taken: (name: string) => Promise<boolean>,
): Promise<string> => {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`
    if (!(await taken(name))) return name
  }
}

/** "Bracket" → "Bracket.loadpath.json". */
export const studyFileName = (name: string): string => `${name}${STUDY_SUFFIX}`
