/*
 * Numbers print through @loadpath/contracts (format.ts), the one formatter the report, server and
 * solver also use; import it from there, and times too (formatTime). This module keeps what is
 * web-only: durations and part names.
 */

/** The words with their first letter a capital: "the right hole" → "The right hole". */
export const capitalise = (s: string): string => (s ? s[0]?.toUpperCase() + s.slice(1) : s)

/** A run's wall time: "41 s", "2 min 39 s", "1 h 5 min". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`
  const h = Math.floor(m / 60)
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`
}

/** A part as people read it: its name, and the parameters it was made with (hover only). */
export interface PartName {
  readonly name: string
  /** "t 6, fillet 5" for a part a CAD link generated with parameters; null for a plain file. */
  readonly params: string | null
}

/**
 * The one way to name a part from its path or URI: "/demo/l-bracket.step" → "l-bracket.step",
 * "solidcraft://l-bracket?t=6&fillet=5" → "l-bracket" with params "t 6, fillet 5". Never the URI.
 */
export function partDisplayName(path: string): PartName {
  const [where = "", query] = path.split("?", 2)
  const name =
    where
      .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
      .split(/[\\/]/)
      .pop() || where
  const params = query
    ? [...new URLSearchParams(query)].map(([k, v]) => `${k} ${v}`).join(", ") || null
    : null
  return { name, params }
}

/**
 * The one way to name a folder in the UI: its last part, never the full path ("/Users/maya/
 * Loadpath/" → "Loadpath"). Finder shows the rest.
 */
export const folderName = (path: string): string =>
  path.split(/[\\/]/).findLast((part) => part !== "") ?? path

/** Part paths and URIs inside a sentence someone else wrote (a history entry), as part names. */
export const tidyPartRefs = (text: string): string =>
  text.replace(
    /(?:\b[a-z][a-z0-9+.-]*:\/\/|(?<!\w)\/)[^\s,;]+|(?<![\w/])[\w.-]+\?[\w-]+=[^\s,;]*/gi,
    (m) => partDisplayName(m).name,
  )
