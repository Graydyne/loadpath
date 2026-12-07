import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { ccxVersion, parseCcxVersion } from "../src/index.ts"
import { runLive } from "./fixtures.ts"

describe("parseCcxVersion", () => {
  it("reads the release from `ccx -v`", () => {
    expect(parseCcxVersion("\nThis is Version 2.24\n\n")).toBe("2.24")
  })

  it("is null when the output names no release", () => {
    expect(parseCcxVersion("usage: ccx [-i] jobname")).toBeNull()
  })
})

describe.skipIf(resolveTools().ccx === null)("ccxVersion", () => {
  it("asks the ccx this machine resolves", async () => {
    expect(await runLive(ccxVersion)).toMatch(/^\d+(\.\d+)+$/)
  })
})

describe("ccxVersion of a ccx that prints no release", () => {
  it("is null, never a failure: the stamp records, it does not gate a run", async () => {
    const bin = mkdtempSync(join(tmpdir(), "loadpath-silent-ccx-"))
    const silent = join(bin, "ccx")
    writeFileSync(silent, "#!/bin/sh\nexit 0\n", { mode: 0o755 })
    const tools = toolsLayer({ ...resolveTools(), ccx: silent })
    expect(await Effect.runPromise(Effect.provide(ccxVersion, tools))).toBeNull()
  })
})
