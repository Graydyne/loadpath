import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/* loadpath export: the results file from a saved study, its format from --format or --out. */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const SCRIPT = join(import.meta.dirname, "fixtures", "bracket.json")

const loadpath = (...args: string[]) => {
  const result = spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", timeout: 300_000 })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe("loadpath export", () => {
  it("refuses an --out that names no results format before opening the study", () => {
    const r = loadpath("export", "nowhere.loadpath.json", "--out", "x.png", "--json")
    expect(r.code).toBe(2)
    expect(r.stdout).toContain(".vtu")
  })

  it("writes a VTU named by --out and says what opens it", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-cli-"))
    const study = join(dir, "bracket.loadpath.json")
    expect(loadpath("run", SCRIPT, "--out", study, "--json").code).toBe(0)
    const vtu = join(dir, "bracket.vtu")
    const r = loadpath("export", study, "--out", vtu, "--human")
    expect(r.code, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain(`Wrote ${vtu}`)
    expect(r.stdout).toContain("ParaView")
    expect(readFileSync(vtu, "latin1").slice(0, 200)).toContain('type="UnstructuredGrid"')
  })
})
