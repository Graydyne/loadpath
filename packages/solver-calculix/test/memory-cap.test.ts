import { execFileSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ToolMemory, resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { solveDeck } from "../src/index.ts"
import { workDir } from "./fixtures.ts"

/*
 * ccx runs under the same memory cap as every tool child (runProcess in @loadpath/tools): a
 * solve that grows past it is stopped with OutOfMemory instead of taking the machine into swap.
 */

const alive = (marker: string): string[] =>
  execFileSync("ps", ["-A", "-o", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(marker) && !line.includes("ps -A"))

describe("a ccx that grows past the memory cap", () => {
  it("is stopped with OutOfMemory, and leaves no process behind", async () => {
    const marker = `ccx-memcap-${process.pid}`
    const bin = mkdtempSync(join(tmpdir(), "loadpath-hungry-ccx-"))
    const ccx = join(bin, "ccx")
    // A stand-in for a solve whose factor outgrows memory: 40 MB more every 50 ms.
    writeFileSync(
      ccx,
      `#!/bin/sh\nexec "${process.execPath}" -e 'const m = "${marker}"; const held = []; setInterval(() => { if (held.length < 40) held.push(Buffer.alloc(40e6, 1)) }, 50)'\n`,
      { mode: 0o755 },
    )
    const result = await Effect.runPromise(
      Effect.result(
        solveDeck({ deck: "*NODE\n", workDir: workDir(), nodeCount: 1, elementCount: 1 }),
      ).pipe(
        Effect.provideService(ToolMemory, { limitBytes: () => 300e6, sampleEvery: "100 millis" }),
        Effect.provide(toolsLayer({ ...resolveTools(), ccx })),
      ),
    )
    expect(result._tag).toBe("Failure")
    if (result._tag !== "Failure") return
    expect(result.failure.code).toBe("OutOfMemory")
    expect(result.failure.message).toMatch(/CalculiX was stopped: it held [\d.]+ GB of memory/)
    expect(alive(marker)).toEqual([])
  })
})
