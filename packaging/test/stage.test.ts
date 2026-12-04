import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
import { keepPythonFile, toolLayout } from "../src/layout.ts"
import { crossInstalledPython, plan } from "../src/stage.ts"
import { machO } from "./fixtures.ts"

const prefix = (files: Record<string, Buffer | string>, links: Record<string, string> = {}) => {
  const root = mkdtempSync(join(tmpdir(), "loadpath-stage-"))
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), data)
  }
  for (const [link, target] of Object.entries(links)) symlinkSync(target, join(root, link))
  return root
}

const ccx = machO({
  deps: ["@rpath/libblas.3.dylib", "@rpath/libcblas.3.dylib", "@rpath/libgfortran.5.dylib"],
  rpaths: ["@loader_path/../lib"],
  executable: true,
})
const gfortran = machO({ id: "@rpath/libgfortran.5.dylib" })

describe("plan", () => {
  it("bundles a library loaded under several names once and maps the other names to it", () => {
    const env = prefix(
      { "bin/ccx": ccx, "lib/libopenblas.0.dylib": machO({}), "lib/libgfortran.5.dylib": gfortran },
      {
        "lib/libblas.3.dylib": "libopenblas.0.dylib",
        "lib/libcblas.3.dylib": "libopenblas.0.dylib",
      },
    )
    const staged = plan("macho", [{ prefix: env, entries: ["bin/ccx"], data: [] }])
    expect([...staged.files.keys()].toSorted()).toEqual([
      "bin/ccx",
      "lib/libgfortran.5.dylib",
      "lib/libopenblas.0.dylib",
    ])
    expect(Object.fromEntries(staged.aliases)).toEqual({
      "libblas.3.dylib": "libopenblas.0.dylib",
      "libcblas.3.dylib": "libopenblas.0.dylib",
    })
  })

  it("keeps a library that two prefixes share once when the bytes match, and refuses when not", () => {
    const solver = (lib: Buffer) =>
      prefix({
        "bin/ccx": machO({
          deps: ["@rpath/libgfortran.5.dylib"],
          rpaths: ["@loader_path/../lib"],
          executable: true,
        }),
        "lib/libgfortran.5.dylib": lib,
      })
    const env = prefix({
      "bin/gmsh": machO({
        deps: ["@rpath/libgfortran.5.dylib"],
        rpaths: ["@loader_path/../lib"],
        executable: true,
      }),
      "lib/libgfortran.5.dylib": gfortran,
    })
    const sources = (other: string) => [
      { prefix: env, entries: ["bin/gmsh"], data: [] },
      { prefix: other, entries: ["bin/ccx"], data: [] },
    ]
    expect([...plan("macho", sources(solver(gfortran))).files.keys()].toSorted()).toEqual([
      "bin/ccx",
      "bin/gmsh",
      "lib/libgfortran.5.dylib",
    ])
    expect(() =>
      plan("macho", sources(solver(machO({ id: "@rpath/libgfortran.5.dylib", rpaths: ["x"] })))),
    ).toThrow(/lib\/libgfortran\.5\.dylib differs/)
  })

  it("refuses a prefix whose closure is incomplete, naming what is missing", () => {
    const env = prefix({ "bin/ccx": ccx })
    expect(() => plan("macho", [{ prefix: env, entries: ["bin/ccx"], data: [] }])).toThrow(
      /bin\/ccx needs @rpath\/libblas\.3\.dylib/,
    )
  })

  it("copies Python sources as they are", () => {
    const env = prefix({ "lib/python3.12/os.py": "import sys\n" })
    const staged = plan("macho", [{ prefix: env, entries: [], data: ["lib/python3.12/os.py"] }])
    expect([...staged.files.keys()]).toEqual(["lib/python3.12/os.py"])
  })
})

describe("crossInstalledPython", () => {
  it("moves noarch files a cross install left at lib/python3.12 to Windows' Lib/site-packages", () => {
    const env = prefix({
      "lib/python3.12/site-packages/gmsh.py": "# gmsh\n",
      "lib/python3.12/site-packages/__pycache__/gmsh.cpython-312.pyc": "",
      "lib/python3.12/site-packages/pip/__init__.py": "",
      "Lib/os.py": "",
    })
    const win = toolLayout("win-64")
    const moved = crossInstalledPython(env, win)
    expect(Object.fromEntries(moved)).toEqual({
      "Lib/site-packages/gmsh.py": "lib/python3.12/site-packages/gmsh.py",
    })
    const staged = plan("pe", [{ prefix: env, entries: [], data: [], renamed: moved }])
    expect([...staged.files.keys()]).toEqual(["Lib/site-packages/gmsh.py"])
    expect(keepPythonFile(win, "Lib/python3.12/site-packages/gmsh.py")).toBe(false)
  })

  it("moves nothing for a Unix layout", () => {
    const env = prefix({ "lib/python3.12/site-packages/gmsh.py": "" })
    expect(crossInstalledPython(env, toolLayout("osx-arm64")).size).toBe(0)
  })
})
