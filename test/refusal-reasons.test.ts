import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import {
  commandsNamed,
  loadpathError,
  personWords,
  stepError,
  unknownCommandError,
} from "../packages/contracts/src/index"
import { callArguments, literalsIn, stripComments, walk } from "./source-scan"

/*
 * A person is shown a refusal without the sentences that name a command (contracts personWords).
 * A message that gives its reason in such a sentence would lose it, so every message says the
 * reason first, in a sentence of its own, and names a command after that or in the fix.
 */

const ROOT = join(import.meta.dirname, "..")
const SOURCES = ["packages", "apps"].flatMap((dir) =>
  walk(join(ROOT, dir)).filter((f) => /\/src\/.*\.tsx?$/.test(f) && !/\/(gallery|mock)\//.test(f)),
)

/** What a hole in a template says: a command's name, or some other word. */
const filled = (hole: string): string =>
  /^(?:\w+\.)*cmd$|^commandText\(/.test(hole.trim()) ? "load.add" : "x"

/** Every message a refusal is written with, by where it is. */
const messages = SOURCES.flatMap((file) => {
  const src = stripComments(readFileSync(file, "utf8"))
  const at = (index: number) => `${relative(ROOT, file)}:${src.slice(0, index).split("\n").length}`
  return [
    ...[...src.matchAll(/\bloadpathError\(/g)].map((m) => ({
      where: at(m.index),
      source: callArguments(src, m.index + m[0].length - 1)[1] ?? "",
    })),
    // What a schema's own check says becomes the message of the refusal; one that answers with an
    // error or an object says which text is its message, and is found by the others.
    ...[...src.matchAll(/\bmakeFilter(?:<[^(]*>)?\(/g)]
      .map((m) => ({
        where: at(m.index),
        source: callArguments(src, m.index + m[0].length - 1)[0] ?? "",
      }))
      .filter(({ source }) => !/\bmessage:|\bloadpathError\(/.test(source)),
    ...[...src.matchAll(/\bmessage:(?=[^,;]*?["`])/g)].map((m) => ({
      where: at(m.index),
      source: callArguments(`(${src.slice(m.index + m[0].length)}`, 0)[0] ?? "",
    })),
  ].flatMap(({ where, source }) => literalsIn(source, filled).map((text) => ({ where, text })))
}).filter(({ text }) => /\s/.test(text))

describe("the reason of a refusal, for a person", () => {
  it("is found in the source at all", () => {
    expect(messages.length).toBeGreaterThan(200)
  })

  it("is in a sentence that names no command", () => {
    const lost = messages.filter(({ text }) => {
      if (commandsNamed(text).length === 0) return false
      // The envelope before a reason ("Invalid load.add command: …") is cut off, not the reason.
      const said = personWords(text)
      const first = text.replace(/^Invalid [\w.]+ command: (?:field "[^"]*": )?/, "").slice(0, 12)
      return !said.startsWith(first)
    })
    expect(lost.map(({ where, text }) => `${where} ${text}`)).toEqual([])
  })

  it("survives being a step of several changes", () => {
    const step = loadpathError("NoGeometry", "No part yet.", "Import one first.")
    expect(personWords(stepError(step, 2, "support.add").message)).toBe("No part yet.")
    const invalid = 'Invalid load.add command: field "value": "5" has no unit.'
    const field = loadpathError("InvalidCommand", invalid, "Give a unit.")
    expect(personWords(stepError(field, 0, "load.add").message)).toBe('"5" has no unit.')
  })

  it("is given for a command that does not exist", () => {
    expect(personWords(unknownCommandError("load.ad").message)).toMatch(/is not a Loadpath command/)
  })
})
