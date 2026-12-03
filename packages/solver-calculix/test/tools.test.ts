import { describe, expect, it } from "vitest"
import { resolveCcx, type ToolHost } from "../src/tools.ts"

const ROOT = "/repo"
const PASTIX = `${ROOT}/.tools/ccx-pastix/bin/ccx`
const CONDA = `${ROOT}/.tools/env/bin/ccx`

const host = (executables: readonly string[], env: Record<string, string> = {}): ToolHost => ({
  env,
  repoRoot: ROOT,
  isExecutable: (path) => executables.includes(path),
})

describe("resolveCcx", () => {
  it("prefers the PaStiX build over the conda-forge ccx", () => {
    expect(resolveCcx(host([PASTIX, CONDA]))).toBe(PASTIX)
  })

  it("falls back to the conda-forge ccx when PaStiX is not built", () => {
    expect(resolveCcx(host([CONDA]))).toBe(CONDA)
  })

  it("then searches PATH", () => {
    expect(resolveCcx(host(["/usr/local/bin/ccx"], { PATH: "/usr/bin:/usr/local/bin" }))).toBe(
      "/usr/local/bin/ccx",
    )
  })

  it("lets LOADPATH_CCX override both builds", () => {
    expect(resolveCcx(host([PASTIX, CONDA, "/opt/ccx"], { LOADPATH_CCX: "/opt/ccx" }))).toBe(
      "/opt/ccx",
    )
  })

  it("does not fall back when LOADPATH_CCX names a missing file", () => {
    expect(resolveCcx(host([PASTIX, CONDA], { LOADPATH_CCX: "/opt/missing" }))).toBeUndefined()
  })

  it("finds nothing outside a repo with an empty PATH", () => {
    expect(resolveCcx({ env: {}, repoRoot: undefined, isExecutable: () => true })).toBeUndefined()
  })
})
