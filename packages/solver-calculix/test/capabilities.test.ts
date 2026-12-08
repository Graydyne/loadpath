import { execFileSync } from "node:child_process"
import { chmodSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Effect, Fiber } from "effect"
import { describe, expect, it } from "vitest"
import { ccxSolvers } from "../src/index.ts"
import { runLive } from "./fixtures.ts"
import { resolveTools, ToolsLive } from "@loadpath/tools"

/** ccx processes this test process started, zombies included. */
const ccxChildren = (): string[] =>
  execFileSync("ps", ["-A", "-o", "ppid=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([ppid, comm]) => ppid === String(process.pid) && (comm ?? "").includes("ccx"))
    .map((parts) => parts.join(" "))

const ccx = resolveTools().ccx

/** A path no earlier probe has cached, for the same binary. */
const freshPath = (): string => {
  const link = join(tempDir("loadpath-ccx-link-"), "ccx")
  symlinkSync(ccx ?? "", link)
  return link
}

describe.skipIf(ccx === null)("ccxSolvers", () => {
  it("leaves no ccx process behind", async () => {
    await runLive(ccxSolvers(freshPath()))
    expect(ccxChildren()).toEqual([])
  })

  it.each([0, 5, 15, 30, 60])(
    "leaves no ccx process behind when the caller is interrupted %i ms into the probe",
    async (ms) => {
      const fiber = Effect.runFork(Effect.provide(ccxSolvers(freshPath()), ToolsLive))
      await new Promise((resolve) => setTimeout(resolve, ms))
      await runLive(Fiber.interrupt(fiber))
      expect(ccxChildren()).toEqual([])
    },
  )
})

describe("ccxSolvers of a ccx that could not be run", () => {
  it("asks again next time: a probe that did not run says nothing about the binary", async () => {
    // A stand-in that "solves" every deck (the apex moves down), first without its execute bit.
    const standIn = join(tempDir("loadpath-ccx-stand-in-"), "ccx")
    writeFileSync(standIn, "#!/bin/sh\nprintf '    4  0.0  0.0  -1.0\\n' > probe.dat\n", {
      mode: 0o644,
    })
    expect([...(await runLive(ccxSolvers(standIn)))]).toEqual([])
    chmodSync(standIn, 0o755)
    expect([...(await runLive(ccxSolvers(standIn)))].toSorted()).toEqual([
      "iterative-scaling",
      "pastix",
      "spooles",
    ])
  })
})
