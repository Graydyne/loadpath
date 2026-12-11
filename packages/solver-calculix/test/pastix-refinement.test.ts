import { readFileSync } from "node:fs"
import { join } from "node:path"
import { resolveTools } from "@loadpath/tools"
import { describe, expect, it } from "vitest"
import { ccxSolvers, solveLinearStatic } from "../src/index.ts"
import {
  elementFacesOf,
  equilibriumError,
  meshPart,
  nodesOf,
  planeWithNormal,
  runLive,
} from "./fixtures.ts"

/*
 * PaStiX factors in single precision and refines the solution with GMRES to 1e-12. On most
 * stiffness matrices the true residual stalls above that, and unpatched PaStiX 6.4.0 then
 * restarted GMRES once per iteration until its limit of 50: half the solve time of a 380k-element
 * study (50 s of 104 s). scripts/patches/pastix-6.4.0-gmres-stall.patch stops refining once a
 * restart no longer halves the residual. This cantilever stalled at 50 iterations before it.
 */

const MAX_REFINEMENT_ITERATIONS = 10

const ccx = resolveTools().ccx
const hasPastix = ccx !== null && (await runLive(ccxSolvers(ccx))).has("pastix")

/** The refinement iterations PaStiX printed to the ccx log. */
const refinementIterations = (log: string): number =>
  [...log.matchAll(/^\s*- iteration (\d+) :/gm)].reduce((n, m) => Math.max(n, Number(m[1])), 0)

describe.skipIf(!hasPastix)("PaStiX refinement", () => {
  it("stops once the residual stops falling, with the solution in equilibrium", async () => {
    const part = await meshPart("cantilever", 2)
    const result = await runLive(
      solveLinearStatic({
        mesh: part.mesh,
        materials: { all: { E: 210_000, nu: 0.3, density: 7.85e-9 } },
        supports: [{ kind: "fixed", nodes: nodesOf(part, part.face(planeWithNormal([-1, 0, 0]))) }],
        ties: [],
        contacts: [],
        connectors: [],
        loads: [
          {
            kind: "faceForce",
            faces: elementFacesOf(part, part.face(planeWithNormal([1, 0, 0]))),
            total: [0, 0, -100],
          },
        ],
        workDir: part.workDir,
        solver: "pastix",
      }),
    )
    const iterations = refinementIterations(readFileSync(join(part.workDir, "job.log"), "utf8"))
    expect(iterations).toBeGreaterThan(0)
    expect(iterations).toBeLessThanOrEqual(MAX_REFINEMENT_ITERATIONS)
    expect(equilibriumError(part, result)).toBeLessThan(1e-6)
  })
})
