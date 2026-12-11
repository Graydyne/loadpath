import { describe, expect, it } from "vitest"
import { diagnoseLog } from "../src/log.ts"
import { solveDeck, solveLinearStatic } from "../src/index.ts"
import { failureOf, workDir } from "./fixtures.ts"
import { oneTet } from "./one-tet.ts"

/** A valid deck for one straight C3D10 held at three corners, with `extra` lines before *STEP. */
const deck = (extra: readonly string[]) =>
  [
    "*NODE, NSET=NALL",
    "1, 0, 0, 0",
    "2, 1, 0, 0",
    "3, 0, 1, 0",
    "4, 0, 0, 1",
    "5, 0.5, 0, 0",
    "6, 0.5, 0.5, 0",
    "7, 0, 0.5, 0",
    "8, 0, 0, 0.5",
    "9, 0.5, 0, 0.5",
    "10, 0, 0.5, 0.5",
    "*ELEMENT, TYPE=C3D10, ELSET=EALL",
    "1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10",
    "*MATERIAL, NAME=M",
    "*ELASTIC",
    "1000, 0.3",
    "*SOLID SECTION, ELSET=EALL, MATERIAL=M",
    "*BOUNDARY",
    "1, 1, 3, 0",
    "2, 1, 3, 0",
    "3, 1, 3, 0",
    ...extra,
    "*STEP",
    "*STATIC",
    "*CLOAD",
    "4, 3, 1.0",
    "*NODE FILE",
    "U",
    "*EL FILE",
    "S",
    "*END STEP",
    "",
  ].join("\n")

describe("reading the CalculiX log", () => {
  it("fails when CalculiX skips a card it cannot read, though it exits 0", async () => {
    // ccx warns and carries on without the card: here a support would silently vanish.
    const error = await failureOf(
      solveDeck({
        deck: deck(["*BOUNDRY", "4, 1, 3, 0"]),
        workDir: workDir(),
        nodeCount: 10,
        elementCount: 1,
      }),
    )
    expect(error.code).toBe("SolverFailed")
    expect(error.message).toContain("*BOUNDRY")
  })

  it("names the inverted element and where it is when the Jacobian is not positive", async () => {
    // Fold the midside node of edge 1-2 up towards corner 4.
    const error = await failureOf(
      solveLinearStatic({
        mesh: oneTet({ 4: [-0.4, 0, 0.6] }),
        materials: { all: { E: 1000, nu: 0.3, density: 0 } },
        supports: [{ kind: "fixed", nodes: [0, 1, 2] }],
        ties: [],
        contacts: [],
        connectors: [],
        loads: [{ kind: "faceForce", faces: [[0, 3]], total: [0, 0, 1] }],
        workDir: workDir(),
      }),
    )
    expect(error.code).toBe("SolverFailed")
    expect(error.message).toMatch(/inverted/)
    expect(error.message).toContain("(0.25, 0.25, 0.25)")
    expect(error.fix).toMatch(/mesh/i)
  })

  it("lists every element ccx reports with a nonpositive Jacobian", () => {
    const log = [
      " *ERROR in e_c3d: nonpositive jacobian",
      "        determinant in element           7",
      "",
      " *ERROR in e_c3d: nonpositive jacobian",
      "        determinant in element          12",
    ].join("\n")
    expect(diagnoseLog(log)).toEqual({ kind: "invertedElements", elements: [6, 11] })
  })

  it("tells the iterative solver's non-convergence apart from other errors", () => {
    expect(diagnoseLog(" *ERROR in PCG: no convergence;").kind).toBe("notConverged")
  })

  it("passes other warnings on instead of dropping them", () => {
    const log = [
      " Static analysis was selected",
      " *WARNING in gen3dforc: applied",
      "          moment is not used",
      "",
      " Job finished",
    ].join("\n")
    expect(diagnoseLog(log)).toEqual({
      kind: "ok",
      warnings: ["*WARNING in gen3dforc: applied moment is not used"],
      untied: [],
    })
  })
})
