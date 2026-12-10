import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { LOADPATH_ERROR_CODES, commandSpec } from "@loadpath/contracts"
import {
  HOSTILE_VALUES,
  MAX_REPLY_TEXT,
  PATH_PLACEHOLDERS,
  jsonText,
  replyProblems,
} from "@loadpath/contracts/testing"
import { tempDir } from "@loadpath/temp/testing"
import type { Host } from "@loadpath/tools"
import { Effect, Exit, Schema, Scope } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { run } from "../src/commands/run.ts"

/*
 * The hostile-input sweep through `loadpath run --json`, the CLI's JSON entry point, run in this
 * process: scripts whose whole text, whose step, whose command name or whose file path is a hostile
 * value. Each must print one JSON document, `ok: true` or a typed, plain-words error, and exit 0,
 * 1 or 2; it never throws.
 */

/** A host that is never told to stop; its scope closes when the run is done. */
const testHost = (): Host & { readonly close: () => Promise<void> } => {
  const scope = Scope.makeUnsafe()
  return {
    stopped: new Promise(() => undefined),
    onStop: () => () => undefined,
    stopWhenStdinCloses: () => undefined,
    scope,
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  }
}

const Reply = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optionalKey(
    Schema.Struct({ code: Schema.String, message: Schema.String, fix: Schema.String }),
  ),
  failed: Schema.optionalKey(
    Schema.Struct({
      cmd: Schema.String,
      error: Schema.Struct({ code: Schema.String, message: Schema.String, fix: Schema.String }),
    }),
  ),
})
const readReply = Schema.decodeUnknownSync(Schema.fromJsonString(Reply))

/** Run one script text through `loadpath run --json`: its exit code and what it printed. */
const runScript = async (dir: string, text: string) => {
  const path = join(dir, "script.json")
  writeFileSync(path, text)
  const printed: string[] = []
  const write = vi
    .spyOn(process.stdout, "write")
    .mockImplementation((chunk: string | Uint8Array) => {
      printed.push(String(chunk))
      return true
    })
  const host = testHost()
  try {
    const code = await run([path, "--json"], host)
    return { code, stdout: printed.join("") }
  } finally {
    write.mockRestore()
    await host.close()
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

const PATH_COMMANDS = [
  "geometry.import",
  "study.open",
  "study.save",
  "study.copy",
  "report.export",
  "results.export",
] as const

const values = HOSTILE_VALUES.filter((x) => x.json)

/** The scripts: the whole file, a step, a command name and a path, each a hostile value. */
const scripts = (): readonly { readonly label: string; readonly text: string }[] => [
  { label: "not JSON", text: "[{" },
  { label: "empty file", text: "" },
  { label: "byte order mark", text: '﻿[{"cmd": "study.check"}]' },
  ...values.flatMap((x) => {
    const value = x.value === PATH_PLACEHOLDERS.symlink ? "/etc/passwd" : x.value
    return [
      { label: `whole script ${x.name}`, text: jsonText(value) },
      { label: `step ${x.name}`, text: jsonText([value]) },
      { label: `cmd ${x.name}`, text: jsonText([{ cmd: value }]) },
      ...PATH_COMMANDS.map((cmd) => ({
        label: `${cmd} path ${x.name}`,
        text: jsonText([{ ...commandSpec(cmd).examples[0], path: value }]),
      })),
    ]
  }),
]

const CODES: ReadonlySet<string> = new Set(LOADPATH_ERROR_CODES)

describe("hostile input through loadpath run --json", () => {
  it("prints one JSON document with a typed, plain-words error, and never throws", async () => {
    const dir = tempDir("loadpath-cli-hostile-")
    const found: string[] = []
    const all = scripts()
    for (const s of all) {
      let ran: { code: number; stdout: string }
      try {
        ran = await runScript(dir, s.text)
      } catch (error) {
        found.push(`${s.label}: threw ${String(error).slice(0, 160)}`)
        continue
      }
      if (![0, 1, 2].includes(ran.code)) found.push(`${s.label}: exit code ${ran.code}`)
      if (ran.stdout.length > 4 * MAX_REPLY_TEXT)
        found.push(`${s.label}: printed ${ran.stdout.length} characters`)
      let reply: typeof Reply.Type
      try {
        reply = readReply(ran.stdout)
      } catch {
        found.push(`${s.label}: did not print one JSON reply: ${ran.stdout.slice(0, 120)}`)
        continue
      }
      const error = reply.error ?? reply.failed?.error
      if (reply.ok) continue
      if (error === undefined) {
        found.push(`${s.label}: failed without an error`)
        continue
      }
      if (!CODES.has(error.code)) found.push(`${s.label}: code ${error.code}`)
      for (const p of replyProblems(error, s.text)) found.push(`${s.label}: ${p}`)
    }
    expect(found).toEqual([])
    expect(all.length).toBeGreaterThan(500)
  }, 600_000)
})
