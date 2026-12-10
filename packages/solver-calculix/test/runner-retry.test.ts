import { chmodSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { type LinearSolver, type SolveRequest, solveLinearStatic } from "../src/index.ts"
import { workDir } from "./fixtures.ts"
import { oneTet } from "./one-tet.ts"

/*
 * A linear solver that breaks at run time (a crash, an error it prints) must not fail the study:
 * the solve runs again once with SPOOLES and says so in plain words. The broken solver is a
 * wrapper around the real ccx that crashes whenever its deck asks for it, except for the
 * one-element probe `ccxSolvers` runs, so the binary still looks as if it has that solver.
 */

const realCcx = resolveTools().ccx

const breaking = (solver: string, how: "crash" | "error" | "hang"): string => {
  const dir = workDir()
  const path = join(dir, "ccx")
  const fault = {
    crash: `echo " Factorizing the matrix with ${solver}"; kill -SEGV $$`,
    error: `echo " *ERROR in ${solver}: the factorization failed"; exit 0`,
    hang: "sleep 600",
  }[how]
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      // $2 is the job name (ccx -i <job>); `ccxSolvers` probes with a job named probe.
      `if [ "$2" != probe ] && grep -q "SOLVER=${solver}" "$2.inp"; then`,
      `  ${fault}`,
      "fi",
      `exec "${realCcx}" "$@"`,
      "",
    ].join("\n"),
  )
  chmodSync(path, 0o755)
  return path
}

/** One tetrahedron, its base held, pushed down on its slanted face. */
const request = (solver: LinearSolver, dir: string): SolveRequest => {
  return {
    mesh: oneTet(),
    materials: { all: { E: 210_000, nu: 0.3, density: 7.85e-9 } },
    supports: [{ kind: "fixed", nodes: [0, 1, 2, 4, 5, 6] }],
    ties: [],
    contacts: [],
    connectors: [],
    loads: [{ kind: "faceForce", faces: [[0, 3]], total: [0, 0, -100] }],
    workDir: dir,
    solver,
    timeoutMs: 120_000,
  }
}

const solveWith = (ccx: string, req: SolveRequest) =>
  Effect.runPromise(
    solveLinearStatic(req).pipe(Effect.provide(toolsLayer({ ...resolveTools(), ccx }))),
  )

describe.skipIf(realCcx === null)("a linear solver that fails at run time", () => {
  it.each(["crash", "error"] as const)(
    "solves again with SPOOLES after a PaStiX %s, and says so",
    async (how) => {
      const ccx = breaking("PASTIX", how)
      const result = await solveWith(ccx, request("pastix", workDir()))
      expect(result.solver).toBe("spooles")
      expect(result.fallback).toEqual({ from: "pastix", reason: expect.any(String) })
      expect(result.warnings.join(" ")).toMatch(
        /^PaStiX, the fast solver, failed on this model, so it was solved again with SPOOLES/,
      )
      expect(result.appliedTotal[2]).toBeCloseTo(-100)
    },
  )

  it("does not retry a failure that is the model's, not the solver's", async () => {
    const ccx = breaking("PASTIX", "crash")
    const req = request("pastix", workDir())
    await expect(solveWith(ccx, { ...req, supports: [] })).rejects.toMatchObject({
      code: "RigidBodyMotion",
    })
  })
})
