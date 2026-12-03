import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { type Manifest, checkFiles, describeFiles } from "../src/manifest.ts"

describe("checkFiles", () => {
  it("names missing, changed and unlisted files", () => {
    const root = mkdtempSync(join(tmpdir(), "loadpath-manifest-"))
    mkdirSync(join(root, "bin"))
    writeFileSync(join(root, "bin", "ccx"), "solver")
    writeFileSync(join(root, "bin", "gmsh"), "mesher")
    writeFileSync(join(root, "manifest.json"), "{}")
    const manifest = { files: describeFiles(root) } as unknown as Manifest
    expect(manifest.files.map((f) => f.path)).toEqual(["bin/ccx", "bin/gmsh"])
    expect(checkFiles(root, manifest)).toEqual([])

    writeFileSync(join(root, "bin", "ccx"), "patched")
    rmSync(join(root, "bin", "gmsh"))
    writeFileSync(join(root, "bin", "extra"), "?")
    expect(checkFiles(root, manifest)).toEqual([
      "changed bin/ccx",
      "missing bin/gmsh",
      "unlisted bin/extra",
    ])
  })
})
