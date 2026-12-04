/*
 * Feature handles in agent text. People read a hole by where it is ("the front hole in the
 * base"); an agent needs the name it targets ("hole1") to act on what it read. The MCP server and
 * the CLI pass their text through `withHandles`; the app never does, so the UI stays plain.
 */

/** A feature's handle and every way the place namer says it, longest first or not. */
export interface FeatureHandle {
  readonly handle: string
  readonly words: readonly string[]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** "next to the front hole in the base" → "next to the front hole in the base (hole1)". */
export const withHandles = (text: string, handles: readonly FeatureHandle[]): string => {
  const byWords = new Map<string, string>()
  for (const h of handles) for (const w of h.words) byWords.set(w, h.handle)
  if (byWords.size === 0) return text
  // Longest first, so "the front hole in the base" wins over "the front hole"; whole words only.
  // A handle already there is matched with its words and kept as it is.
  const alternatives = [...byWords.keys()].toSorted((a, b) => b.length - a.length).map(escape)
  const names = [...new Set(byWords.values())].map(escape).join("|")
  const pattern = new RegExp(`(${alternatives.join("|")})(?![\\w-])( \\((?:${names})\\))?`, "g")
  return text.replace(pattern, (match: string, words: string, given?: string) =>
    given === undefined ? `${words} (${byWords.get(words) ?? ""})` : match,
  )
}
