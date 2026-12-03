import { describe, expect, it } from "vitest"
import { readBinary } from "../src/binary.ts"
import { elf, fatMachO, machO, pe } from "./fixtures.ts"

describe("readBinary", () => {
  it("reads a dylib's install name, loads (weak too) and rpaths", () => {
    const b = readBinary(
      machO({
        id: "@rpath/libgmsh.4.15.dylib",
        deps: ["@rpath/libomp.dylib", "/usr/lib/libSystem.B.dylib"],
        weakDeps: ["@rpath/libweak.dylib"],
        rpaths: ["@loader_path/", "/opt/build/lib"],
      }),
    )
    expect(b).toEqual({
      format: "macho",
      id: "@rpath/libgmsh.4.15.dylib",
      deps: ["@rpath/libomp.dylib", "/usr/lib/libSystem.B.dylib", "@rpath/libweak.dylib"],
      rpaths: ["@loader_path/", "/opt/build/lib"],
      executable: false,
    })
  })

  it("merges the slices of a universal binary", () => {
    const b = readBinary(
      fatMachO(
        machO({ deps: ["@rpath/a.dylib"], executable: true }),
        machO({ deps: ["@rpath/a.dylib", "@rpath/b.dylib"], rpaths: ["@executable_path/../lib"] }),
      ),
    )
    expect(b).toMatchObject({
      format: "macho",
      deps: ["@rpath/a.dylib", "@rpath/b.dylib"],
      rpaths: ["@executable_path/../lib"],
      executable: true,
    })
  })

  it("reads DT_NEEDED, DT_SONAME and DT_RUNPATH from an ELF, preferring RUNPATH over RPATH", () => {
    expect(
      readBinary(
        elf({
          soname: "libgmsh.so.4.15",
          needed: ["libc.so.6", "libgomp.so.1"],
          runpath: "$ORIGIN/../lib:$ORIGIN",
          rpath: "/ignored",
        }),
      ),
    ).toEqual({
      format: "elf",
      soname: "libgmsh.so.4.15",
      deps: ["libc.so.6", "libgomp.so.1"],
      rpaths: ["$ORIGIN/../lib", "$ORIGIN"],
    })
    expect(readBinary(elf({ needed: ["libm.so.6"], rpath: "/opt/lib" }))).toMatchObject({
      rpaths: ["/opt/lib"],
    })
  })

  it("reads both imported and delay-loaded DLLs from a PE", () => {
    expect(readBinary(pe(["gmsh.dll", "KERNEL32.dll"], ["ole32.dll"]))).toEqual({
      format: "pe",
      deps: ["gmsh.dll", "KERNEL32.dll", "ole32.dll"],
    })
  })

  it("returns null for anything else", () => {
    expect(readBinary(Buffer.from("#!/usr/bin/env python\nprint('hi')\n".repeat(4)))).toBeNull()
    expect(readBinary(Buffer.alloc(10))).toBeNull()
  })
})
