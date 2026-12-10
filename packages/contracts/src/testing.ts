import { commandCatalog } from "./catalog"
import type { CommandName } from "./commands"
import { LOADPATH_ERROR_CODES } from "./errors"
import { isRecord } from "./schema-util"

/*
 * The hostile-input sweep's payloads (`@loadpath/contracts/testing`): values an agent, a script
 * or a broken client could send, and every command's catalog examples with each of its fields
 * replaced by each of them. The list of commands comes from the catalog, so a new command is
 * swept without anyone adding it here. Each entry point's test (contracts decode, the session,
 * MCP tools, CLI scripts) sends them and holds the reply to `replyProblems`.
 */

const LONG = 100_000

/** An object nested `depth` levels deep, built without recursion. */
const nested = (depth: number): unknown => {
  let value: unknown = {}
  for (let i = 0; i < depth; i++) value = { a: value }
  return value
}

/** An array nested `depth` levels deep. */
const nestedArray = (depth: number): unknown => {
  let value: unknown = []
  for (let i = 0; i < depth; i++) value = [value]
  return value
}

/** The hostile values, by what they try; `json` is false for values JSON cannot carry. */
export interface HostileValue {
  readonly name: string
  readonly value: unknown
  readonly json: boolean
}

const v = (name: string, value: unknown, json = true): HostileValue => ({ name, value, json })

/**
 * Paths an agent could name to read or write outside the study folder, or files that are not
 * there. `symlink` and `directory` are placeholders the session tests swap for a real link out of
 * the workspace and a real folder (`PATH_PLACEHOLDERS`).
 */
export const PATH_PLACEHOLDERS = {
  symlink: "<symlink out of the study folder>",
  directory: "<a folder, not a file>",
} as const

export const HOSTILE_VALUES: readonly HostileValue[] = [
  // Nulls and wrong types
  v("null", null),
  v("true", true),
  v("zero", 0),
  v("empty string", ""),
  v("empty object", {}),
  v("empty array", []),
  v("array of nulls", [null, null]),
  v("number where text goes", 12345),
  v("object where text goes", { value: "5 mm" }),
  v("array where an object goes", [{ cmd: "study.check" }]),
  v("undefined", undefined, false),
  // Numbers
  v("NaN", Number.NaN, false),
  v("Infinity", Number.POSITIVE_INFINITY, false),
  v("-Infinity", Number.NEGATIVE_INFINITY, false),
  v("1e308", 1e308),
  v("-1e308", -1e308),
  v("negative zero", -0),
  v("huge negative", -1e15),
  v("smallest subnormal", 5e-324),
  v("unsafe integer", 2 ** 60),
  v("fraction for a count", 1.5),
  // Numbers as quantities
  v("NaN with a unit", "NaN mm"),
  v("Infinity with a unit", "Infinity N"),
  v("1e308 with a unit", "1e308 N"),
  v("overflowing quantity", "1e999 MPa"),
  v("-1e308 with a unit", "-1e308 mm"),
  v("negative zero with a unit", "-0 mm"),
  v("hex quantity", "0x10 mm"),
  v("quantity with no number", "mm"),
  v("long number", `${"9".repeat(LONG)} mm`),
  // Long strings
  v("100k characters", "a".repeat(LONG)),
  v("100k digits", "9".repeat(LONG)),
  // Unicode and control characters
  v("NUL", "a\u0000b"),
  v("control characters", "\u0001\u0007\u001b[31mred\u001b[0m"),
  v("newlines", "line one\nline two\r\n"),
  v("right-to-left override", "\u202eeta.step"),
  v("lone surrogate", "\ud800"),
  v("emoji", "😀🔩"),
  v("inherited property name", "constructor"),
  v("prototype name", "__proto__"),
  v("zero-width", "\u200b\u200d\ufeff"),
  v("combining marks", "e\u0301\u0301\u0301\u0301"),
  // Nesting and size
  v("deeply nested object", nested(10_000)),
  v("deeply nested array", nestedArray(10_000)),
  v("wide object", Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`k${i}`, i]))),
  v(
    "long array",
    Array.from({ length: 100_000 }, () => 0),
  ),
  v("prototype keys", JSON.parse('{"__proto__": {"polluted": true}, "constructor": 1}')),
  // Paths
  v("parent path", "../../../../../../etc/passwd"),
  v("absolute path outside", "/etc/passwd"),
  v("root folder", "/"),
  v("home path", "~/.ssh/id_rsa"),
  v("windows path", "C:\\Windows\\System32\\config\\SAM"),
  v("missing file", "no-such-part.step"),
  v("missing study", "no-such-study.loadpath.json"),
  v("symlink out", PATH_PLACEHOLDERS.symlink),
  v("folder for a file", PATH_PLACEHOLDERS.directory),
  v("file URL", "file:///etc/passwd"),
  // Ids and selectors that point at nothing
  v("face out of range", "f999999"),
  v("item out of range", "load-999999"),
  v("history entry out of range", "h-999999"),
  v("hole out of range", "hole999"),
  v("unknown named face", "face.nowhere"),
  v("index out of range", "holes.mount[999]"),
  v("negative index", "holes.mount[-1]"),
  v("faces list of nothing", { faces: ["f999999"] }),
  v("query matching nothing", { query: { kind: "hole", largest: 0 } }),
  v("empty faces", { faces: [] }),
  v("empty names", { names: [] }),
]

/** One hostile payload: a command (or not) with a label that says what was changed. */
export interface HostileCase {
  readonly label: string
  readonly command: CommandName | null
  readonly payload: unknown
  readonly json: boolean
}

/** Every field path of an example, objects and arrays included, up to `depth` levels down. */
const fieldPaths = (value: unknown, depth = 3, prefix: readonly PropertyKey[] = []) => {
  const out: (readonly PropertyKey[])[] = []
  if (depth === 0) return out
  const entries: [PropertyKey, unknown][] = Array.isArray(value)
    ? value.slice(0, 2).map((x, i) => [i, x])
    : isRecord(value)
      ? Object.entries(value)
      : []
  for (const [key, child] of entries) {
    if (prefix.length === 0 && key === "cmd") continue
    const path = [...prefix, key]
    out.push(path)
    for (const inner of fieldPaths(child, depth - 1, path)) out.push(inner)
  }
  return out
}

const setAt = (value: unknown, path: readonly PropertyKey[], next: unknown): unknown => {
  const [head, ...rest] = path
  if (head === undefined) return next
  if (Array.isArray(value)) {
    const copy = [...value]
    copy[Number(head)] = setAt(value[Number(head)], rest, next)
    return copy
  }
  const record = isRecord(value) ? value : {}
  return { ...record, [head]: setAt(record[String(head)], rest, next) }
}

const removeAt = (value: unknown, path: readonly PropertyKey[]): unknown => {
  const [head, ...rest] = path
  if (head === undefined || !isRecord(value)) return value
  if (rest.length > 0) return { ...value, [head]: removeAt(value[String(head)], rest) }
  const { [String(head)]: _, ...kept } = value
  return kept
}

const pathText = (path: readonly PropertyKey[]) => path.map(String).join(".")

/** Which commands to sweep and which of their examples: all of them by default. */
export interface HostileOptions {
  readonly commands?: readonly CommandName[]
  /** How many examples of each command to mutate (default all). */
  readonly examples?: number
  /** Only values JSON can carry (for transports that serialise). */
  readonly jsonOnly?: boolean
}

/**
 * The sweep: whole hostile payloads in place of a command, then for every catalog command and
 * example, each field replaced by each hostile value, each field removed, an unknown field added
 * and the command name garbled.
 */
export const hostileCases = (options: HostileOptions = {}): readonly HostileCase[] => {
  const values = HOSTILE_VALUES.filter((x) => options.jsonOnly !== true || x.json)
  const cases: HostileCase[] = values.map((x) => ({
    label: `whole payload: ${x.name}`,
    command: null,
    payload: x.value,
    json: x.json,
  }))
  const specs = commandCatalog.filter(
    (s) => options.commands === undefined || options.commands.includes(s.name),
  )
  for (const spec of specs) {
    const examples = spec.examples.slice(0, options.examples ?? spec.examples.length)
    for (const [i, example] of examples.entries()) {
      const at = `${spec.name} example ${i + 1}`
      cases.push({
        label: `${at}: unknown field`,
        command: spec.name,
        payload: { ...example, extra: 1 },
        json: true,
      })
      for (const x of values)
        cases.push({
          label: `${at}: cmd ${x.name}`,
          command: spec.name,
          payload: { ...example, cmd: x.value },
          json: x.json,
        })
      for (const path of fieldPaths(example)) {
        cases.push({
          label: `${at}: ${pathText(path)} removed`,
          command: spec.name,
          payload: removeAt(example, path),
          json: true,
        })
        for (const x of values)
          cases.push({
            label: `${at}: ${pathText(path)} ${x.name}`,
            command: spec.name,
            payload: setAt(example, path, x.value),
            json: x.json,
          })
      }
    }
  }
  return cases
}

/** The longest message or fix a refusal may have: a 100k-character input is never echoed whole. */
export const MAX_REPLY_TEXT = 2000

const CODES: ReadonlySet<string> = new Set(LOADPATH_ERROR_CODES)

/** Every text in a payload, joined, looked at a few levels down. */
const textsIn = (input: unknown, depth = 0): string => {
  if (typeof input === "string") return input
  if (depth > 8 || typeof input !== "object" || input === null) return ""
  return Object.values(input)
    .slice(0, 32)
    .map((x: unknown) => textsIn(x, depth + 1))
    .join(" ")
}

/** Text with every quoted input taken out, so an echoed "NaN mm" is not taken for a leak. */
const unquoted = (text: string): string => text.replace(/"(?:[^"\\]|\\.)*"/g, '""')

/**
 * What is wrong with an error reply as people and agents read it; empty when it is a typed,
 * plain-words refusal. Codes the MCP layer raises for a crash (InternalError) count as wrong.
 */
export const replyProblems = (
  error: { readonly code: string; readonly message: string; readonly fix: string },
  /** The payload refused: a word it carries as text ("NaN mm") may be repeated back. */
  input?: unknown,
): readonly string[] => {
  const sent = typeof input === "string" ? input : textsIn(input)
  const problems: string[] = []
  if (!CODES.has(error.code)) problems.push(`code ${error.code} is not a Loadpath error code`)
  if (error.code === "InternalError") problems.push("an internal error: something threw")
  for (const [field, text] of [
    ["message", error.message],
    ["fix", error.fix],
  ] as const) {
    if (typeof text !== "string" || text.trim() === "") {
      problems.push(`${field} is empty`)
      continue
    }
    if (text.length > MAX_REPLY_TEXT) problems.push(`${field} is ${text.length} characters long`)
    if (/\n\s+at |\bat .+:\d+:\d+\)?$/m.test(text)) problems.push(`${field} has a stack trace`)
    const bare = unquoted(text)
    if (/\[object Object\]/.test(bare)) problems.push(`${field} says [object Object]`)
    const leaked = /\b(undefined|NaN)\b/.exec(bare)?.[1]
    if (leaked !== undefined && !sent.includes(leaked)) problems.push(`${field} says ${leaked}`)
    if (/\b(TypeError|RangeError|SyntaxError|ReferenceError)\b/.test(bare))
      problems.push(`${field} names a JavaScript error`)
  }
  return problems
}

/**
 * `value` as JSON text, without recursion: JSON.stringify overflows the stack on the sweep's
 * deeply nested values, which a client can still send as text.
 */
export const jsonText = (value: unknown): string => {
  const out: string[] = []
  const stack: unknown[] = [value]
  while (stack.length > 0) {
    const next = stack.pop()
    if (typeof next === "symbol") {
      out.push(String(next.description))
      continue
    }
    if (next === null || typeof next !== "object") {
      out.push(JSON.stringify(next) ?? "null")
      continue
    }
    const entries: [string | null, unknown][] = Array.isArray(next)
      ? next.map((x) => [null, x])
      : Object.entries(next)
    out.push(Array.isArray(next) ? "[" : "{")
    stack.push(Symbol(Array.isArray(next) ? "]" : "}"))
    for (let i = entries.length - 1; i >= 0; i--) {
      const [key, child] = entries[i] ?? [null, null]
      stack.push(child)
      if (key !== null) stack.push(Symbol(`${JSON.stringify(key)}:`))
      if (i > 0) stack.push(Symbol(","))
    }
  }
  return out.join("")
}
