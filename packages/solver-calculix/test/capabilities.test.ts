import { execFileSync } from "node:child_process"
import { mkdtempSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Fiber } from "effect"
import { describe, expect, it } from "vitest"
import { ccxSolvers, resolveCcx } from "../src/index.ts"

/** ccx processes this test process started, zombies included. */
const ccxChildren = (): string[] =>
  execFileSync("ps", ["-A", "-o", "ppid=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(([ppid, comm]) => ppid === String(process.pid) && (comm ?? "").includes("ccx"))
    .map((parts) => parts.join(" "))

const ccx = resolveCcx()

/** A path no earlier probe has cached, for the same binary. */
const freshPath = (): string => {
  const link = join(mkdtempSync(join(tmpdir(), "loadpath-ccx-link-")), "ccx")
  symlinkSync(ccx ?? "", link)
  return link
}

describe.skipIf(ccx === undefined)("ccxSolvers", () => {
  it("leaves no ccx process behind", async () => {
    await Effect.runPromise(ccxSolvers(freshPath()))
    expect(ccxChildren()).toEqual([])
  })

  it.each([0, 5, 15, 30, 60])(
    "leaves no ccx process behind when the caller is interrupted %i ms into the probe",
    async (ms) => {
      const fiber = Effect.runFork(ccxSolvers(freshPath()))
      await new Promise((resolve) => setTimeout(resolve, ms))
      await Effect.runPromise(Fiber.interrupt(fiber))
      expect(ccxChildren()).toEqual([])
    },
  )
})
