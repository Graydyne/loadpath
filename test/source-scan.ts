import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"

/* Helpers for the repo-wide source scans in this folder. */

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", ".turbo", "coverage"])

/** Every file under `dir`, skipping dependencies and build output; none when it is missing. */
export const walk = (dir: string): string[] => {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names.flatMap((n) => {
    if (SKIP_DIRS.has(n)) return []
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

/**
 * The code with its comments blanked out (strings, template literals and identifiers kept), so a
 * match is in something a program says or names. Line breaks are kept for line numbers.
 */
export function stripComments(src: string): string {
  let out = ""
  let i = 0
  let quote: string | null = null
  while (i < src.length) {
    const c = src[i] ?? ""
    const next = src[i + 1] ?? ""
    if (quote !== null) {
      out += c
      if (c === "\\") {
        out += next
        i += 2
        continue
      }
      if (c === quote) quote = null
      i += 1
    } else if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i += 1
    } else if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2)
      const stop = end === -1 ? src.length : end + 2
      out += src.slice(i, stop).replace(/[^\n]/g, "")
      i = stop
    } else {
      if (c === '"' || c === "'" || c === "`") quote = c
      out += c
      i += 1
    }
  }
  return out
}
