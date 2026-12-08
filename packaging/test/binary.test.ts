import { describe, expect, it } from "vitest"
import { dllNamesIn, machArches, readBinary } from "../src/binary.ts"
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
      minOs: null,
    })
  })

  it("reads the oldest macOS a Mach-O runs on, the newest of a universal binary's slices", () => {
    const deps = ["/usr/lib/libSystem.B.dylib"]
    expect(readBinary(machO({ deps, minOs: 0x000b0000 }))).toMatchObject({ minOs: "11.0" })
    expect(readBinary(machO({ deps, minOs: 0x000a0f02 }))).toMatchObject({ minOs: "10.15.2" })
    expect(
      readBinary(fatMachO(machO({ deps, minOs: 0x000b0000 }), machO({ deps, minOs: 0x001c0000 }))),
    ).toMatchObject({ minOs: "28.0" })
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

  it("reads the DLLs a PE's exports forward to (conda's libblas.dll forwards to openblas.dll)", () => {
    const forwards = ["openblas.dll.dgemm_", "openblas.#12", "NTDLL.RtlFoo", "lapack.dsyev_"]
    expect(readBinary(pe(["KERNEL32.dll"], [], forwards))).toEqual({
      format: "pe",
      deps: ["KERNEL32.dll", "openblas.dll", "NTDLL.dll", "lapack.dll"],
    })
  })

  it("finds the ASCII DLL names a binary may load by name, not its UTF-16 version resource", () => {
    const image = Buffer.concat([
      Buffer.from("\0\0mkl_core.2.dll\0Kernels\\MKL_AVX2.2.DLL\0", "latin1"),
      Buffer.from("\0OriginalFilename\0zlib1.dll\0", "utf16le"),
    ])
    expect(dllNamesIn(image).toSorted()).toEqual(["mkl_avx2.2.dll", "mkl_core.2.dll"])
  })

  it("returns null for anything else", () => {
    expect(readBinary(Buffer.from("#!/usr/bin/env python\nprint('hi')\n".repeat(4)))).toBeNull()
    expect(readBinary(Buffer.alloc(10))).toBeNull()
  })
})

describe("machArches", () => {
  it("names a thin Mach-O's CPU and every slice of a universal one, from the header alone", () => {
    expect(machArches(machO({ cpu: "x86_64" }))).toEqual(["x86_64"])
    expect(machArches(machO({}))).toEqual(["arm64"])
    const fat = fatMachO(machO({ cpu: "x86_64" }), machO({ cpu: "arm64" }))
    expect(machArches(fat.subarray(0, 64))).toEqual(["x86_64", "arm64"])
  })

  it("is null for anything that is not a Mach-O, a Java class file included", () => {
    expect(machArches(elf({}))).toBeNull()
    expect(machArches(Buffer.from("#!/bin/sh\n"))).toBeNull()
    expect(machArches(Buffer.alloc(2))).toBeNull()
    const javaClass = Buffer.alloc(16)
    javaClass.writeUInt32BE(0xcafebabe, 0)
    javaClass.writeUInt32BE(0x00000034, 4)
    expect(machArches(javaClass)).toBeNull()
  })
})
