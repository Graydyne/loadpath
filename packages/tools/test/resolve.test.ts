import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { toolLayout, toolPaths } from "../../../packaging/src/layout.ts"
import {
  TOOLS_ROOT_ENV,
  type ToolLookup,
  findToolsRoot,
  osFor,
  resolveTools,
  toolsRoot,
} from "../src/index.ts"

const ROOT = "/repo"
const PASTIX = `${ROOT}/.tools/ccx-pastix/bin/ccx`
const CONDA = `${ROOT}/.tools/env/bin/ccx`

const lookup = (
  executables: readonly string[],
  over: Partial<Omit<ToolLookup, "isExecutable">> = {},
): ToolLookup => ({
  env: {},
  prefix: null,
  root: ROOT,
  os: osFor("darwin"),
  isExecutable: (path) => executables.includes(path),
  ...over,
})

describe("resolveTools", () => {
  it("prefers the PaStiX ccx to conda-forge's", () => {
    expect(resolveTools(lookup([PASTIX, CONDA])).ccx).toBe(PASTIX)
    expect(resolveTools(lookup([CONDA])).ccx).toBe(CONDA)
  })

  it("falls back to PATH, and to nothing", () => {
    const env = { PATH: "/usr/bin:/usr/local/bin" }
    expect(resolveTools(lookup(["/usr/local/bin/ccx"], { env })).ccx).toBe("/usr/local/bin/ccx")
    expect(resolveTools(lookup([], { root: null }))).toEqual({
      ccx: null,
      python: null,
      gmsh: null,
      gmshHelpers: null,
    })
  })

  it("lets a LOADPATH_* variable win, and never replaces a wrong one", () => {
    const env = { LOADPATH_CCX: "/opt/ccx", LOADPATH_PYTHON: "/opt/missing" }
    const found = resolveTools(
      lookup([PASTIX, "/opt/ccx", `${ROOT}/.tools/env/bin/python`], { env }),
    )
    expect(found.ccx).toBe("/opt/ccx")
    expect(found.python).toBeNull()
  })

  it("ignores an empty variable", () => {
    expect(resolveTools(lookup([CONDA], { env: { LOADPATH_CCX: "" } })).ccx).toBe(CONDA)
  })

  it("finds the helpers in the repo, never on PATH", () => {
    const helpers = `${ROOT}/packages/mesher-gmsh/python`
    expect(resolveTools(lookup([helpers])).gmshHelpers).toBe(helpers)
    const env = { PATH: "/bin" }
    expect(resolveTools(lookup(["/bin/python"], { env, root: null })).gmshHelpers).toBeNull()
  })

  it("searches a bundle prefix before the repo", () => {
    const found = resolveTools(lookup(["/app/tools/bin/ccx", PASTIX], { prefix: "/app/tools" }))
    expect(found.ccx).toBe("/app/tools/bin/ccx")
  })

  it("looks where packaging/src/build.ts puts the tools on every platform", () => {
    const cases = [
      ["darwin", "osx-arm64", "/t"],
      ["linux", "linux-64", "/t"],
      ["win32", "win-64", "C:\\t"],
    ] as const
    for (const [name, conda, prefix] of cases) {
      const os = osFor(name)
      const rel = toolPaths(conda)
      const at = (r: string) => os.path.join(prefix, ...r.split("/"))
      const expected = {
        ccx: at(rel.ccx),
        python: at(rel.python),
        gmsh: at(rel.gmsh),
        gmshHelpers: at(rel.gmshHelpers),
      }
      expect(rel.ccx).toBe(toolLayout(conda).ccx)
      const found = resolveTools(lookup(Object.values(expected), { prefix, os, root: null }))
      expect(found).toEqual(expected)
    }
  })

  describe("on Windows", () => {
    const os = osFor("win32")
    const win = (executables: readonly string[], over: Partial<ToolLookup> = {}) =>
      lookup(executables, { os, root: "C:\\src\\loadpath", ...over })

    it("joins with backslashes and finds the .exe tools in the conda Windows layout", () => {
      const ccx = "C:\\src\\loadpath\\.tools\\env\\Library\\bin\\ccx.exe"
      const python = "C:\\src\\loadpath\\.tools\\env\\python.exe"
      const found = resolveTools(win([ccx, python]))
      expect(found.ccx).toBe(ccx)
      expect(found.python).toBe(python)
    })

    it("splits PATH on semicolons, whatever the variable's case, and looks for ccx.exe", () => {
      const env = { Path: "C:\\Windows;D:\\CalculiX\\bin;" }
      const found = resolveTools(win(["D:\\CalculiX\\bin\\ccx.exe"], { env, root: null }))
      expect(found.ccx).toBe("D:\\CalculiX\\bin\\ccx.exe")
    })

    it("keeps a drive-letter path in a LOADPATH_* variable as it is", () => {
      const env = { LOADPATH_CCX: "D:\\ccx\\ccx.exe" }
      expect(resolveTools(win(["D:\\ccx\\ccx.exe"], { env })).ccx).toBe("D:\\ccx\\ccx.exe")
    })
  })
})

const twoRoots = (path: string) => ["/repo/.tools", "/other/.tools"].includes(path)
const onlyWorkspaceFile = (path: string) => path === "/repo/pnpm-workspace.yaml"

describe("toolsRoot", () => {
  it("takes an explicit root first, then LOADPATH_TOOLS_ROOT", () => {
    const env = { [TOOLS_ROOT_ENV]: "/from/env" }
    expect(toolsRoot(env, "/given")).toBe("/given")
    expect(toolsRoot(env)).toBe("/from/env")
  })

  it("finds the nearest folder holding .tools above each start, in order", () => {
    expect(findToolsRoot(["/repo/apps/cli/dist", "/other"], twoRoots)).toBe("/repo")
    expect(findToolsRoot(["/nowhere/bin", "/other/x"], twoRoots)).toBe("/other")
    expect(findToolsRoot(["/nowhere"], twoRoots)).toBeNull()
  })

  it("ignores pnpm-workspace.yaml: only .tools marks the root", () => {
    expect(findToolsRoot(["/repo/packages/tools"], onlyWorkspaceFile)).toBeNull()
  })

  it("finds this checkout's .tools from the working directory", () => {
    expect(toolsRoot({})).toBe(join(import.meta.dirname, "..", "..", ".."))
  })
})
