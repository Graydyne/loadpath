import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { runCcx } from "../src/index.ts"
import { workDir } from "./fixtures.ts"

/** One tet held at its base, apex pulled down; every node printed. */
const DECK = [
  "*NODE, NSET=NALL",
  "1, 0, 0, 0",
  "2, 1, 0, 0",
  "3, 0, 1, 0",
  "4, 0, 0, 1",
  "*ELEMENT, TYPE=C3D4, ELSET=EALL",
  "1, 1, 2, 3, 4",
  "*MATERIAL, NAME=M",
  "*ELASTIC",
  "1000, 0.3",
  "*SOLID SECTION, ELSET=EALL, MATERIAL=M",
  "*BOUNDARY",
  "1, 1, 3, 0",
  "2, 1, 3, 0",
  "3, 1, 3, 0",
  "*STEP",
  "*STATIC",
  "*CLOAD",
  "4, 3, -1",
  "*NODE PRINT, NSET=NALL",
  "U",
  "*END STEP",
  "",
].join("\n")

describe("runCcx", () => {
  it("runs a deck in a directory with the product's ccx", async () => {
    const dir = workDir()
    writeFileSync(join(dir, "tet.inp"), DECK)
    const run = await runCcx(dir, "tet", { threads: 1 })
    expect(run.ok).toBe(true)
    expect(readFileSync(join(dir, "tet.dat"), "utf8")).toContain("displacements")
  })

  it("reports a deck ccx rejects, with its log", async () => {
    const dir = workDir()
    writeFileSync(join(dir, "bad.inp"), "*NODE\n1, 0, 0, 0\n*ELEMENT, TYPE=C3D10\n1, 1, 2\n")
    const run = await runCcx(dir, "bad", { threads: 1 })
    expect(run.ok).toBe(false)
    if (!run.ok) expect(run.reason).toMatch(/ERROR/)
  })
})
