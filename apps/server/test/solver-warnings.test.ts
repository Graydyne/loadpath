import { solveDeck } from "@loadpath/solver-calculix"
import { ToolsLive } from "@loadpath/tools"
import { Effect, Result } from "effect"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
// Not exported by the solver package: the log reader that decides what reaches `warnings`.
import { diagnoseLog } from "../../../packages/solver-calculix/src/log.ts"
import { solverCheck } from "../src/pipeline/summary.ts"
import { FACE_ID } from "./helpers.ts"
import { oneTetDeck } from "./one-tet-deck.ts"

describe("CalculiX warnings", () => {
  it("never leave a run plainly trusted: the solver check warns, in words", () => {
    // What reaches SolveResult.warnings: a warning in a run ccx otherwise finished.
    const log = [
      " *WARNING in gen3dforc: applied",
      "          moment is not used",
      "",
      " Job finished",
    ].join("\n")
    const diagnosis = diagnoseLog(log)
    if (diagnosis.kind !== "ok") throw new Error(`unexpected ${diagnosis.kind}`)
    const check = solverCheck(diagnosis.warnings)
    expect(check.status).toBe("warn")
    expect(check.message).toBe(
      "Trusted with caveats: CalculiX warned that applied moment is not used.",
    )
    expect(check.message).not.toMatch(/\*WARNING|gen3dforc/)
    expect(check.message).not.toMatch(FACE_ID)
  })

  it("passes a run without warnings", () => {
    expect(solverCheck([])).toMatchObject({ id: "solver", status: "pass" })
  })

  it("refuses a deck whose output request ccx warns about and skips", async () => {
    // ccx exits 0 here; the warning is an input warning, so the solver refuses it rather than
    // letting it reach `warnings` (checked: every warning a linear static deck of ours can
    // trigger is of this kind).
    const deck = oneTetDeck("*EL PRINT, ELSET=EALL\nPEEQ")
    const run = await Effect.runPromise(
      Effect.result(
        solveDeck({
          deck,
          workDir: mkdtempSync(join(tmpdir(), "loadpath-warn-")),
          nodeCount: 10,
          elementCount: 1,
        }),
      ).pipe(Effect.provide(ToolsLive)),
    )
    expect(Result.isFailure(run)).toBe(true)
  })
})
