import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  type ToolchainStamp,
  RunInfoSchema,
  ToolchainStampSchema,
  VersionSchema,
  runChangeSentence,
  runInfo,
  toolchainRows,
} from "../src/index"

/*
 * The toolchain stamp: every value typed, and the sentence a rerun on another toolchain says.
 */

const v = (version: string) => VersionSchema.make(version)
const PASTIX: ToolchainStamp = {
  loadpath: v("0.0.0"),
  ccx: v("2.24"),
  linearSolver: "pastix",
  gmsh: v("4.15.2"),
  occ: v("8.0.2"),
  elementType: "C3D10",
  meshSize: 2.5,
}
const SPOOLES: ToolchainStamp = { ...PASTIX, linearSolver: "spooles" }

describe("toolchain stamp", () => {
  it("says a ccx that printed no release is of unknown version", () => {
    const rows = toolchainRows({ ...PASTIX, ccx: null })
    expect(rows.find((r) => r.label === "CalculiX")?.value).toBe("version unknown")
  })

  it("refuses free text where the set is known", () => {
    const decode = Schema.decodeUnknownResult(ToolchainStampSchema)
    expect(decode({ ...PASTIX, linearSolver: "pardiso" })._tag).toBe("Failure")
    expect(decode({ ...PASTIX, elementType: "C3D4" })._tag).toBe("Failure")
    expect(decode({ ...PASTIX, ccx: "This is Version 2.24" })._tag).toBe("Failure")
    expect(decode({ ...PASTIX, meshSize: 0 })._tag).toBe("Failure")
    expect(decode(PASTIX)._tag).toBe("Success")
  })

  it("has no change on the first run or on the same toolchain", () => {
    expect(runInfo(PASTIX, null).change).toBeNull()
    expect(runInfo(PASTIX, { toolchain: PASTIX, trustedPeak: 120, sameSetup: true }).change).toBe(
      null,
    )
  })

  it("does not count a mesh size change alone as another toolchain", () => {
    const previous = { toolchain: { ...PASTIX, meshSize: 3 }, trustedPeak: 120, sameSetup: false }
    expect(runInfo(PASTIX, previous).change).toBeNull()
  })

  it("refuses a change record whose toolchain did not change", () => {
    const decode = Schema.decodeUnknownResult(RunInfoSchema)
    const same = {
      toolchain: PASTIX,
      change: { previous: PASTIX, trustedPeak: 120, sameSetup: true },
    }
    expect(decode(same)._tag).toBe("Failure")
  })
})

describe("runChangeSentence", () => {
  it("names the switched linear solver and how far the trusted peak moved", () => {
    const run = runInfo(PASTIX, { toolchain: SPOOLES, trustedPeak: 120, sameSetup: true })
    expect(runChangeSentence(run, 123)).toBe(
      "Since the last run the toolchain changed (linear solver SPOOLES → PaStiX); the trusted peak moved from 120 MPa to 123 MPa (+3%).",
    )
  })

  it("says the peak did not move when it reads the same", () => {
    const run = runInfo(SPOOLES, { toolchain: PASTIX, trustedPeak: 120.0001, sameSetup: true })
    expect(runChangeSentence(run, 120.0002)).toBe(
      "Since the last run the toolchain changed (linear solver PaStiX → SPOOLES); the trusted peak did not move (120 MPa).",
    )
  })

  it("lists every changed tool, with the mesh size when it moved too", () => {
    const before = { ...PASTIX, ccx: v("2.23"), gmsh: v("4.14.0"), meshSize: 3 }
    const run = runInfo(PASTIX, { toolchain: before, trustedPeak: 100, sameSetup: true })
    expect(runChangeSentence(run, 90)).toBe(
      "Since the last run the toolchain changed (CalculiX 2.23 → 2.24, Gmsh 4.14.0 → 4.15.2, mesh size 3 mm → 2.5 mm); the trusted peak moved from 100 MPa to 90 MPa (−10%).",
    )
  })

  it("warns that a changed setup shares the difference", () => {
    const run = runInfo(PASTIX, { toolchain: SPOOLES, trustedPeak: 100, sameSetup: false })
    expect(runChangeSentence(run, 110)).toMatch(
      /moved from 100 MPa to 110 MPa \(\+10%\)\. The setup changed too, so not all of that is the toolchain's\.$/,
    )
  })

  it("says so when there is no trusted peak to compare", () => {
    const run = runInfo(PASTIX, { toolchain: SPOOLES, trustedPeak: null, sameSetup: true })
    expect(runChangeSentence(run, 110)).toBe(
      "Since the last run the toolchain changed (linear solver SPOOLES → PaStiX); one of the two runs has no trusted peak to compare.",
    )
  })

  it("is null when nothing changed", () => {
    expect(runChangeSentence(runInfo(PASTIX, null), 100)).toBeNull()
  })
})
