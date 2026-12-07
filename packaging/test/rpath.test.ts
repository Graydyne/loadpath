import { describe, expect, it } from "vitest"
import { absoluteRefs, planFix } from "../src/rpath.ts"

describe("planFix", () => {
  it("leaves an already relocatable conda binary alone", () => {
    const b = {
      format: "macho",
      id: null,
      deps: ["@rpath/libomp.dylib", "/usr/lib/libSystem.B.dylib"],
      rpaths: ["@loader_path/../lib"],
      executable: true,
      minOs: null,
    } as const
    expect(planFix("bin/ccx", b)).toBeNull()
    expect(absoluteRefs(b)).toEqual([])
  })

  it("drops absolute rpaths and turns absolute installs names into @rpath (FreeCAD's two cases)", () => {
    const b = {
      format: "macho",
      id: "/build/env/lib/libfoo.1.dylib",
      deps: ["/build/env/lib/libbar.2.dylib", "/System/Library/Frameworks/OpenGL.framework/OpenGL"],
      rpaths: ["/build/env/lib"],
      executable: false,
      minOs: null,
    } as const
    expect(absoluteRefs(b)).toEqual([
      "/build/env/lib",
      "/build/env/lib/libbar.2.dylib",
      "/build/env/lib/libfoo.1.dylib",
    ])
    expect(planFix("lib/libfoo.1.dylib", b)?.args).toEqual([
      "-delete_rpath",
      "/build/env/lib",
      "-change",
      "/build/env/lib/libbar.2.dylib",
      "@rpath/libbar.2.dylib",
      "-id",
      "@rpath/libfoo.1.dylib",
      "-add_rpath",
      "@loader_path",
    ])
  })

  it("rewrites loads of an alias to the bundled name", () => {
    const b = {
      format: "macho",
      id: null,
      deps: ["@rpath/libblas.3.dylib", "@rpath/libomp.dylib"],
      rpaths: ["@loader_path/../lib"],
      executable: true,
      minOs: null,
    } as const
    const fix = planFix("bin/ccx", b, new Map([["libblas.3.dylib", "libopenblas.0.dylib"]]))
    expect(fix).toEqual({
      rel: "bin/ccx",
      tool: "install_name_tool",
      args: ["-change", "@rpath/libblas.3.dylib", "@rpath/libopenblas.0.dylib"],
    })
  })

  it("points an ELF at $ORIGIN-relative lib/ and renames aliased DT_NEEDED entries", () => {
    const b = {
      format: "elf",
      soname: null,
      deps: ["libblas.so.3", "libc.so.6"],
      rpaths: ["/build/env/lib", "$ORIGIN"],
    } as const
    expect(
      planFix(
        "lib/python3.12/lib-dynload/_ctypes.so",
        b,
        new Map([["libblas.so.3", "libopenblas.so.0"]]),
      )?.args,
    ).toEqual([
      "--replace-needed",
      "libblas.so.3",
      "libopenblas.so.0",
      "--set-rpath",
      "$ORIGIN:$ORIGIN/../..",
    ])
  })

  it("has nothing to do for PE", () => {
    expect(planFix("Library/bin/ccx.exe", { format: "pe", deps: ["KERNEL32.dll"] })).toBeNull()
  })
})
