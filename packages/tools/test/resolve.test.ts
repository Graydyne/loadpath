import { describe, expect, it } from "vitest"
import { toolLayout, toolPaths } from "../../../packaging/src/layout.ts"
import {
  type Disk,
  TOOLS_ROOT_ENV,
  type ToolLookup,
  checkoutAt,
  findCheckout,
  osFor,
  resolveTools,
  toolsCheckout,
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
  root: { repo: ROOT, tools: `${ROOT}/.tools` },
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
      lookup(executables, {
        os,
        root: { repo: "C:\\src\\loadpath", tools: "C:\\src\\loadpath\\.tools" },
        ...over,
      })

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

/** A disk holding only these files (path to text; null for a folder). */
const disk = (files: Readonly<Record<string, string | null>>): Disk => ({
  exists: (path) => path in files,
  readText: (path) => files[path] ?? null,
})
const twoRoots = disk({ "/repo/.tools": null, "/other/.tools": null })
const at = (repo: string, tools = `${repo}/.tools`) => ({ repo, tools })

describe("toolsCheckout", () => {
  it("takes an explicit root first, then LOADPATH_TOOLS_ROOT", () => {
    const env = { [TOOLS_ROOT_ENV]: "/from/env" }
    expect(toolsCheckout(env, "/given")).toEqual(at("/given"))
    expect(toolsCheckout(env)).toEqual(at("/from/env"))
  })

  it("finds the nearest folder holding .tools above each start, in order", () => {
    expect(findCheckout(["/repo/apps/cli/dist", "/other"], twoRoots)).toEqual(at("/repo"))
    expect(findCheckout(["/nowhere/bin", "/other/x"], twoRoots)).toEqual(at("/other"))
    expect(findCheckout(["/nowhere"], twoRoots)).toBeNull()
  })

  it("ignores bun.lock: only .tools marks the root", () => {
    expect(findCheckout(["/repo/packages/tools"], disk({ "/repo/bun.lock": "" }))).toBeNull()
  })

  it("takes a linked worktree's .tools from its main worktree, never a submodule's parent", () => {
    const worktree = disk({
      "/main/.tools": null,
      "/lane/.git": "gitdir: /main/.git/worktrees/lane\n",
      "/main/.git/worktrees/lane/commondir": "../..\n",
      "/main/sub/.git": "gitdir: ../.git/modules/sub\n",
    })
    expect(findCheckout(["/lane/packages/tools"], worktree)).toEqual(at("/lane", "/main/.tools"))
    expect(checkoutAt("/main/sub", worktree)).toBeNull()
  })
})
