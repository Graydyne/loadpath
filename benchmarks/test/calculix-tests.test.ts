import { cpSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { compareDat, parseDat, referenceDisplacement } from "../src/calculix-tests.ts"
import { CASES_DIR, TOLERANCE, loadCase } from "../src/cases.ts"

// A two-element slice of a CalculiX deck and its .dat, in CalculiX's own layout.
const DECK = `*HEADING
two nodes on the tip face, one at the root
*NODE,NSET=NALL
1,0.,0.,0.
2,0.,0.,8.
3,1.,0.,8.
*ELEMENT,TYPE=C3D4,ELSET=EALL
1,1,2,3,1
*STEP
*STATIC
*END STEP
`

const DAT = `
                        S T E P       1


                                INCREMENT     1


 displacements (vx,vy,vz) for set NALL and time  0.1000000E+01

         1  0.000000E+00  0.000000E+00  0.000000E+00
         2  1.000000E-03  8.000000E-02  2.000000E-04
         3  1.000000E-03  9.000000E-02 -2.000000E-04

 stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set EALL and time  0.1000000E+01

         1   1 -1.000000E+01  2.000000E+00  3.000000E+00  4.000000E+00  5.000000E+00  6.000000E+00
`

describe("CalculiX test-suite files", () => {
  it("reads .dat blocks keyed by node and by element/integration point", () => {
    const blocks = parseDat(DAT)
    expect(blocks.map((b) => b.title)).toEqual([
      "displacements (vx,vy,vz) for set NALL",
      "stresses (elem, integ.pnt.,sxx,syy,szz,sxy,sxz,syz) for set EALL",
    ])
    expect(blocks[0]?.rows.get("3")).toEqual([1e-3, 9e-2, -2e-4])
    expect(blocks[1]?.rows.get("1/1")).toEqual([-10, 2, 3, 4, 5, 6])
  })

  it("measures differences against the largest reference value of each column", () => {
    const ref = parseDat(DAT)
    expect(compareDat(ref, ref).maxError).toBe(0)
    const shifted = parseDat(DAT.replace("9.000000E-02", "9.090000E-02"))
    const result = compareDat(shifted, ref)
    expect(result.maxError).toBeCloseTo(0.01, 6)
    expect(result.worst).toContain("row 3, column 2")
    expect(compareDat(ref.slice(0, 1), ref).failure).not.toBeNull()
  })

  it("averages a displacement component over the nodes on a plane", () => {
    const r = referenceDisplacement(
      { deck: "slice", plane: { axis: "z", value: 8 }, component: 2 },
      { inp: DECK, datRef: DAT },
    )
    if (Result.isFailure(r)) throw new Error(r.failure)
    expect(r.success.nodes).toBe(2)
    expect(r.success.value).toBeCloseTo(0.085, 12)
  })

  it("loads a case referencing a deck with the cross-check tolerance, or skips it", () => {
    const testDir = mkdtempSync(join(tmpdir(), "loadpath-ccx-tests-"))
    for (const deck of ["beam20p", "beampset"]) {
      writeFileSync(join(testDir, `${deck}.inp`), DECK)
      writeFileSync(join(testDir, `${deck}.dat.ref`), DAT)
    }
    const root = mkdtempSync(join(tmpdir(), "loadpath-ccx-case-"))
    const dir = join(root, "ccx-beam-shear")
    cpSync(join(CASES_DIR, "ccx-beam-shear"), dir, { recursive: true })

    const loaded = loadCase(dir, { calculixTests: testDir })
    if (Result.isFailure(loaded)) throw new Error(loaded.failure)
    if (loaded.success.status !== "supported") throw new Error("expected a supported case")
    for (const check of loaded.success.checks) {
      expect(check.tolerance).toBe(TOLERANCE.crossCheck)
      expect(check.reference.value).toBeCloseTo(0.085, 12)
    }

    const skipped = loadCase(dir, { calculixTests: null })
    if (Result.isFailure(skipped)) throw new Error(skipped.failure)
    expect(skipped.success.status).toBe("skipped")
  })
})
