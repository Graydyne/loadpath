import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type LoadpathError, commandCatalog, decodeCommand, parseCommand } from "../src/index"
import { HOSTILE_VALUES, hostileCases, replyProblems } from "../src/testing"

/*
 * The hostile-input sweep at the contracts boundary: every catalog command's examples with each
 * field replaced by each hostile value (testing.ts), through both decoders every entry point uses.
 * Each must decode or be refused with a typed, plain-words error of bounded length; none may throw.
 * The session, MCP and CLI sweeps send the same payloads through their own entry points.
 */

const sweep = (decode: (input: unknown) => Result.Result<unknown, LoadpathError>) => {
  const found: string[] = []
  for (const c of hostileCases()) {
    try {
      const decoded = decode(c.payload)
      if (Result.isSuccess(decoded)) continue
      const error = decoded.failure
      for (const p of replyProblems(
        { code: error._tag, message: error.message, fix: error.fix },
        c.payload,
      ))
        found.push(`${c.label}: ${p}`)
    } catch (error) {
      found.push(`${c.label}: threw ${String(error).slice(0, 120)}`)
    }
  }
  return found
}

describe("hostile input at the contracts boundary", () => {
  it("covers every command in the catalog with every hostile value", () => {
    const commands = new Set(hostileCases().flatMap((c) => (c.command === null ? [] : [c.command])))
    expect([...commands].toSorted()).toEqual(commandCatalog.map((s) => s.name).toSorted())
    expect(HOSTILE_VALUES.length).toBeGreaterThanOrEqual(50)
  })

  it("decodeCommand refuses each one in plain words, without throwing", () => {
    expect(sweep(decodeCommand)).toEqual([])
  }, 120_000)

  it("parseCommand (agent arguments, script lines) refuses each one in plain words", () => {
    expect(sweep(parseCommand)).toEqual([])
  }, 120_000)

  it("says how deep a nested command is instead of overflowing the stack", () => {
    let deep: unknown = {}
    for (let i = 0; i < 10_000; i++) deep = { a: deep }
    const decoded = decodeCommand({ cmd: "geometry.import", path: deep })
    expect(Result.isFailure(decoded) && decoded.failure._tag).toBe("InvalidCommand")
    expect(Result.isFailure(decoded) && decoded.failure.message).toMatch(/nested/)
  })

  it("quotes a long input clipped, never whole", () => {
    const decoded = decodeCommand({ cmd: "a".repeat(100_000) })
    expect(Result.isFailure(decoded) && decoded.failure.message.length).toBeLessThan(300)
  })

  it("refuses a file path that names a folder for every command that writes a file", () => {
    for (const cmd of ["study.save", "study.copy", "report.export", "results.export"]) {
      for (const path of ["/", "out/", "out\\", ".", "..", "out/.."]) {
        const format = cmd === "results.export" ? { format: "vtu" } : {}
        const decoded = decodeCommand({ cmd, path, ...format })
        const code = Result.isFailure(decoded) ? decoded.failure._tag : "decoded"
        expect(code, `${cmd} ${path}`).toBe("InvalidCommand")
      }
    }
  })
})
