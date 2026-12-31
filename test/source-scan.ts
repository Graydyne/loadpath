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

/** The index just past the string or template that opens at `start`. */
const endOfText = (src: string, start: number): number => {
  const quote = src[start]
  let i = start + 1
  while (i < src.length && src[i] !== quote) {
    if (src[i] === "\\") i += 2
    else if (quote === "`" && src.startsWith("${", i)) i = endOfGroup(src, i + 1)
    else i += 1
  }
  return i + 1
}

/** The index just past the bracket that closes the one at `start`. */
const endOfGroup = (src: string, start: number): number => {
  let depth = 0
  let i = start
  while (i < src.length) {
    const c = src[i] ?? ""
    if ("\"'`".includes(c)) {
      i = endOfText(src, i)
      continue
    }
    if ("([{".includes(c)) depth += 1
    if (")]}".includes(c)) depth -= 1
    i += 1
    if (depth === 0) return i
  }
  return i
}

/** The arguments, as written, of the call whose "(" is at `open`; comments must be stripped. */
export const callArguments = (src: string, open: number): string[] => {
  const out: string[] = []
  let from = open + 1
  let i = from
  while (i < src.length) {
    const c = src[i] ?? ""
    if ("\"'`".includes(c)) i = endOfText(src, i)
    else if ("([{".includes(c)) i = endOfGroup(src, i)
    else if (c === "," || ")]}".includes(c)) {
      out.push(src.slice(from, i))
      if (c !== ",") return out
      i += 1
      from = i
    } else i += 1
  }
  return out
}

/** The texts an expression can say, each template's holes said by `fill`. */
export const literalsIn = (expression: string, fill: (hole: string) => string): string[] => {
  const out: string[] = []
  let i = 0
  while (i < expression.length) {
    if (!"\"'`".includes(expression[i] ?? "")) {
      i += 1
      continue
    }
    const end = endOfText(expression, i)
    let text = ""
    for (let k = i + 1; k < end - 1;)
      if (expression[i] === "`" && expression.startsWith("${", k)) {
        const stop = endOfGroup(expression, k + 1)
        text += fill(expression.slice(k + 2, stop - 1))
        k = stop
      } else {
        // An escape stands for the character after it.
        if (expression[k] === "\\") k += 1
        text += expression[k] ?? ""
        k += 1
      }
    out.push(text)
    i = end
  }
  return out
}
