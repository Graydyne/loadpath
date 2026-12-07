import { posix } from "node:path"
import { describe, expect, it } from "vitest"
import type { Binary } from "../src/binary.ts"
import { type PrefixView, closure } from "../src/closure.ts"

/** A prefix of parsed binaries; `links` maps a symlink to the file it points to. */
const view = (
  binaries: Record<string, Binary | null>,
  links: Record<string, string> = {},
  caseInsensitive = false,
): PrefixView => {
  const key = (rel: string) => (caseInsensitive ? rel.toLowerCase() : rel)
  const names = new Map([...Object.keys(binaries), ...Object.keys(links)].map((r) => [key(r), r]))
  return {
    root: "/env",
    find: (rel) => names.get(key(posix.normalize(rel))) ?? null,
    real: (rel) => links[rel] ?? rel,
    inspect: (rel) => binaries[rel] ?? null,
  }
}

const dylib = (deps: string[], rpaths: string[] = ["@loader_path/"]): Binary => ({
  format: "macho",
  id: null,
  deps,
  rpaths,
  executable: false,
  minOs: null,
})

const so = (deps: string[], rpaths: string[] = []): Binary => ({
  format: "elf",
  soname: null,
  deps,
  rpaths,
})

const dll = (deps: string[]): Binary => ({ format: "pe", deps })

describe("closure", () => {
  it("follows @rpath through the loader's and the executables' rpaths, and records names", () => {
    const result = closure(
      "macho",
      view(
        {
          "bin/ccx": {
            format: "macho",
            id: null,
            deps: [
              "@rpath/libblas.3.dylib",
              "@rpath/liblapack.3.dylib",
              "/usr/lib/libSystem.B.dylib",
            ],
            rpaths: ["@loader_path/../lib"],
            executable: true,
            minOs: null,
          },
          "lib/libopenblas.0.dylib": dylib(["@rpath/libgfortran.5.dylib"], []),
          "lib/libgfortran.5.dylib": dylib([]),
        },
        {
          "lib/libblas.3.dylib": "lib/libopenblas.0.dylib",
          "lib/liblapack.3.dylib": "lib/libopenblas.0.dylib",
        },
      ),
      ["bin/ccx"],
    )
    expect(result.missing).toEqual([])
    expect([...result.system.keys()]).toEqual(["/usr/lib/libSystem.B.dylib"])
    expect(Object.fromEntries([...result.files].map(([f, n]) => [f, [...n].toSorted()]))).toEqual({
      "bin/ccx": ["ccx"],
      // libopenblas has no rpath of its own: it is found through ccx's.
      "lib/libopenblas.0.dylib": ["libblas.3.dylib", "liblapack.3.dylib"],
      "lib/libgfortran.5.dylib": ["libgfortran.5.dylib"],
    })
  })

  it("reports a library that resolves nowhere", () => {
    const result = closure("macho", view({ "lib/a.dylib": dylib(["@rpath/gone.dylib"]) }), [
      "lib/a.dylib",
    ])
    expect(result.missing).toEqual([{ from: "lib/a.dylib", dep: "@rpath/gone.dylib" }])
  })

  it("resolves ELF $ORIGIN runpaths and leaves only glibc and the GL stack to the system", () => {
    const result = closure(
      "elf",
      view({
        "bin/gmsh": so(["libgmsh.so.4.15", "libc.so.6"], ["$ORIGIN/../lib"]),
        "lib/libgmsh.so.4.15": so(["libGL.so.1", "libmystery.so.2"], ["$ORIGIN"]),
      }),
      ["bin/gmsh"],
    )
    expect([...result.files.keys()].toSorted()).toEqual(["bin/gmsh", "lib/libgmsh.so.4.15"])
    expect([...result.system.keys()].toSorted()).toEqual(["libGL.so.1", "libc.so.6"])
    expect(result.missing).toEqual([{ from: "lib/libgmsh.so.4.15", dep: "libmystery.so.2" }])
  })

  it("leaves every glibc library to the system, including libmvec (gfortran's vector maths)", () => {
    const glibc = ["libc.so.6", "libm.so.6", "libmvec.so.1", "libanl.so.1", "libdl.so.2"]
    const result = closure("elf", view({ "bin/ccx": so(glibc, []) }), ["bin/ccx"])
    expect([...result.system.keys()].toSorted()).toEqual(glibc.toSorted())
    expect(result.missing).toEqual([])
  })

  it("finds DLLs case-insensitively next to the loader or in Library/bin", () => {
    const result = closure(
      "pe",
      view(
        {
          "python.exe": dll(["python312.dll", "KERNEL32.dll"]),
          "python312.dll": dll(["VCRUNTIME140.dll", "api-ms-win-crt-heap-l1-1-0.dll"]),
          "vcruntime140.dll": dll([]),
          "Library/bin/ccx.exe": dll(["libblas.dll", "nothere.dll"]),
          "Library/bin/libblas.dll": dll([]),
        },
        {},
        true,
      ),
      ["python.exe", "Library/bin/ccx.exe"],
    )
    expect([...result.files.keys()].toSorted()).toEqual([
      "Library/bin/ccx.exe",
      "Library/bin/libblas.dll",
      "python.exe",
      "python312.dll",
      "vcruntime140.dll",
    ])
    expect([...result.system.keys()].toSorted()).toEqual([
      "KERNEL32.dll",
      "api-ms-win-crt-heap-l1-1-0.dll",
    ])
    expect(result.missing).toEqual([{ from: "Library/bin/ccx.exe", dep: "nothere.dll" }])
  })
})
