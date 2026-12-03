import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { HELPERS_DIR, toolLayout } from "../../../packaging/src/layout.ts"
import { resolveToolPaths } from "../src/tools.ts"

const executables = (...paths: string[]) => {
  const set = new Set(paths)
  return (path: string) => set.has(path)
}

describe("resolveToolPaths", () => {
  it("prefers LOADPATH_* env vars over the repo tools", () => {
    const paths = resolveToolPaths({
      env: { LOADPATH_CCX: "/opt/ccx", LOADPATH_PYTHON: "/opt/python" },
      binDir: "/repo/.tools/env/bin",
      platform: "darwin",
      isExecutable: executables(
        "/repo/.tools/env/bin/ccx",
        "/repo/.tools/env/bin/python",
        "/repo/.tools/env/bin/gmsh",
      ),
    })
    expect(paths).toEqual({
      ccx: "/opt/ccx",
      python: "/opt/python",
      gmsh: "/repo/.tools/env/bin/gmsh",
    })
  })

  it("ignores empty env vars", () => {
    const paths = resolveToolPaths({
      env: { LOADPATH_GMSH: "" },
      binDir: "/prefix/bin",
      platform: "linux",
      isExecutable: executables("/prefix/bin/gmsh"),
    })
    expect(paths).toEqual({ gmsh: "/prefix/bin/gmsh" })
  })

  it("leaves out tools that are missing so the session falls back to PATH", () => {
    expect(resolveToolPaths({ env: {}, binDir: "/empty", isExecutable: () => false })).toEqual({})
    expect(resolveToolPaths({ env: {}, binDir: null, isExecutable: () => true })).toEqual({})
  })

  it("finds the bundled tools and mesher helpers in a packaged app's tools prefix", () => {
    const paths = resolveToolPaths({
      env: {},
      binDir: "/app/Resources/tools/bin",
      platform: "darwin",
      isExecutable: executables(
        "/app/Resources/tools/bin/ccx",
        "/app/Resources/tools/bin/python",
        "/app/Resources/tools/bin/gmsh",
        "/app/Resources/tools/mesher-gmsh/python",
      ),
    })
    expect(paths).toEqual({
      ccx: "/app/Resources/tools/bin/ccx",
      python: "/app/Resources/tools/bin/python",
      gmsh: "/app/Resources/tools/bin/gmsh",
      gmshHelpers: "/app/Resources/tools/mesher-gmsh/python",
    })
  })

  it("uses the conda Windows layout: ccx and gmsh in Library/bin, python.exe at the top", () => {
    const root = join("C:", "Loadpath", "resources", "tools")
    const paths = resolveToolPaths({
      env: {},
      binDir: join(root, "bin"),
      platform: "win32",
      isExecutable: executables(
        join(root, "Library", "bin", "ccx.exe"),
        join(root, "python.exe"),
        join(root, "Library", "bin", "gmsh.exe"),
      ),
    })
    expect(paths).toEqual({
      ccx: join(root, "Library", "bin", "ccx.exe"),
      python: join(root, "python.exe"),
      gmsh: join(root, "Library", "bin", "gmsh.exe"),
    })
  })

  it("prefers LOADPATH_GMSH_HELPERS over the bundled helpers", () => {
    const paths = resolveToolPaths({
      env: { LOADPATH_GMSH_HELPERS: "/my/helpers" },
      binDir: "/tools/bin",
      platform: "linux",
      isExecutable: executables("/tools/mesher-gmsh/python"),
    })
    expect(paths).toEqual({ gmshHelpers: "/my/helpers" })
  })

  it("looks where packaging/src/build.ts puts the tools on every platform", () => {
    const cases = [
      ["darwin", "osx-arm64"],
      ["linux", "linux-64"],
      ["win32", "win-64"],
    ] as const
    for (const [platform, conda] of cases) {
      const layout = toolLayout(conda)
      const expected = {
        ccx: join("/t", layout.ccx),
        python: join("/t", layout.python),
        gmsh: join("/t", layout.gmsh),
        gmshHelpers: join("/t", HELPERS_DIR),
      }
      const found = resolveToolPaths({
        env: {},
        binDir: join("/t", "bin"),
        platform,
        isExecutable: executables(...Object.values(expected)),
      })
      expect(found).toEqual(expected)
    }
  })
})
