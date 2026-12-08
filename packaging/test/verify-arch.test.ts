import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { checkArches } from "../src/verify-arch.ts"
import { fatMachO, machO } from "./fixtures.ts"

// An Intel installer must hold Intel code only: an arm64 slice is dead weight, and a binary
// without an x86_64 slice does not start on an Intel Mac. Rosetta on the build Mac would hide
// neither, so the check reads every Mach-O's header.

const tree = () => {
  const root = mkdtempSync(join(tmpdir(), "loadpath-arch-"))
  mkdirSync(join(root, "Contents", "Resources", "tools", "bin"), { recursive: true })
  const at = (rel: string, data: Buffer | string) => writeFileSync(join(root, rel), data)
  at("Contents/Resources/tools/bin/ccx", machO({ cpu: "x86_64", executable: true }))
  at("Contents/Resources/tools/bin/gmsh", machO({ cpu: "arm64", executable: true }))
  at("Contents/Resources/tools/libfat.dylib", fatMachO(machO({ cpu: "x86_64" }), machO({})))
  at("Contents/Resources/tools/run.sh", "#!/bin/sh\n")
  symlinkSync("bin/ccx", join(root, "Contents", "Resources", "tools", "ccx-link"))
  return root
}

describe("checkArches", () => {
  it("names every Mach-O that is not the platform's arch alone, and skips other files", () => {
    const report = checkArches(tree(), "osx-64")
    expect(report.machO).toBe(3)
    expect(report.problems).toEqual([
      "Contents/Resources/tools/bin/gmsh: arm64 (osx-64 needs x86_64 only)",
      "Contents/Resources/tools/libfat.dylib: x86_64, arm64 (osx-64 needs x86_64 only)",
    ])
  })

  it("holds an Apple-silicon build to arm64 the same way", () => {
    expect(checkArches(tree(), "osx-arm64").problems).toEqual([
      "Contents/Resources/tools/bin/ccx: x86_64 (osx-arm64 needs arm64 only)",
      "Contents/Resources/tools/libfat.dylib: x86_64, arm64 (osx-arm64 needs arm64 only)",
    ])
  })
})
