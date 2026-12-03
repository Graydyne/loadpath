/**
 * Typing help for CadQuery-style selector strings in a selection box (docs/ARCHITECTURE.md,
 * selector item 5). The grammar and its errors are the server's; this only proposes the next
 * piece to type and says what each piece means.
 */

export interface Completion {
  /** The whole input after accepting: what the field shows next. */
  readonly text: string
  /** The piece added, as the list shows it: ">Z", "and", "[-2]". */
  readonly label: string
  readonly detail: string
}

const AXES = ["X", "Y", "Z"] as const
const DIRECTIONS: readonly [string, string][] = [
  [">", "furthest along +"],
  ["<", "furthest along −"],
  ["+", "planar, facing +"],
  ["-", "planar, facing −"],
  ["|", "normal or axis parallel to "],
  ["#", "normal or axis perpendicular to "],
]
const TYPES: readonly [string, string][] = [
  ["PLANE", "planar faces"],
  ["CYLINDER", "cylindrical faces (holes, bosses)"],
  ["CONE", "conical faces"],
  ["SPHERE", "spherical faces"],
  ["TORUS", "toroidal faces (fillets on round edges)"],
  ["BSPLINE", "freeform faces"],
  ["OTHER", "any other surface"],
]

const TERMS: readonly { label: string; detail: string }[] = [
  ...DIRECTIONS.flatMap(([op, words]) =>
    AXES.map((a) => ({
      label: `${op}${a}`,
      detail: `${words}${a}`,
    })),
  ),
  ...TYPES.map(([t, detail]) => ({ label: `%${t}`, detail })),
]

/** A complete term at the end of the input: ">Z", "|Y", "%CYLINDER", ">Z[-2]", or ")". */
const COMPLETE_END =
  /(?:[<>+\-|#][XYZ](?:\[-?\d+\])?|%(?:PLANE|CYLINDER|CONE|SPHERE|TORUS|BSPLINE|OTHER)|\))\s*$/
const EXTREME_END = /[<>][XYZ]\s*$/

/**
 * What can come next. After nothing, an operator or "(": the terms (filtered by what is typed of
 * one). After a complete term: "and", "or", and an index "[-2]" after ">Z" or "<Z".
 */
export function queryCompletions(input: string): Completion[] {
  const base = input.replace(/\s+$/, "")
  if (base !== "" && COMPLETE_END.test(input)) {
    const out: Completion[] = []
    if (EXTREME_END.test(input))
      out.push({ text: `${base}[-2]`, label: "[-2]", detail: "the second level from that end" })
    out.push({ text: `${base} and `, label: "and", detail: "faces matching both" })
    out.push({ text: `${base} or `, label: "or", detail: "faces matching either" })
    return out
  }
  // The partial term being typed: after the last space or "(" ("%CY", ">", "").
  const m = /(^|[\s(])([^\s()]*)$/.exec(input)
  const partial = (m?.[2] ?? "").toUpperCase()
  const head = input.slice(0, input.length - partial.length)
  const terms = TERMS.filter((t) => t.label.startsWith(partial)).map((t) => ({
    text: `${head}${t.label}`,
    label: t.label,
    detail: t.detail,
  }))
  const words =
    partial === "" && /(^|\s(and|or)\s|\()\s*$/i.test(input)
      ? [{ text: `${input}not `, label: "not", detail: "faces not matching what follows" }]
      : []
  return [...words, ...terms]
}

/** The matched faces in place words: "2 faces: the top of the base, hole1". */
export function describeMatches(matches: readonly { readonly name: string }[]): string {
  const names = matches.map((m) => m.name)
  const shown = names.slice(0, 3).join(", ")
  const more = names.length > 3 ? ` and ${names.length - 3} more` : ""
  return names.length === 0
    ? "No faces match."
    : `${names.length === 1 ? "1 match" : `${names.length} matches`}: ${shown}${more}.`
}

/** True while the last term is half typed ("%CY", "and "): asking the server now only errors. */
export const isMidTerm = (input: string): boolean =>
  !COMPLETE_END.test(input) && queryCompletions(input).length > 0

/**
 * A server error about a typed string as one line: its reason and its fix, without the command
 * envelope ("Invalid geometry.query command: field …:") or the example command meant for agents.
 */
export function queryErrorSentence(error: { readonly message: string; readonly fix: string }) {
  const reason = error.message.replace(/^Invalid [\w.]+ command: field "[^"]*": /, "")
  const fix = error.fix.split(/\s*Example of a valid /)[0]?.trim() ?? ""
  return reason === error.message || fix === "" ? reason : `${reason} ${fix}`
}
