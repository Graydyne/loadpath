import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  type Component,
  LICENSE_INDEX,
  type LicenseIndex,
  attribute,
  isCopyleft,
  licenseProblems,
  origins,
  readCondaRecords,
  sourceOffer,
  writeLicenses,
} from "../src/licenses.ts"
import type { Manifest } from "../src/manifest.ts"

const write = (root: string, files: Record<string, string>) => {
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), data)
  }
}

/** A conda prefix with two installed packages and their extracted copies in a package cache. */
const condaPrefix = () => {
  const root = mkdtempSync(join(tmpdir(), "loadpath-lic-"))
  const prefix = join(root, "env")
  const cache = join(root, "pkgs")
  const pkg = (name: string, license: string, files: string[], extra: Record<string, string>) => {
    const dir = join(cache, `${name}-1.0-0`)
    write(dir, extra)
    write(prefix, {
      [`conda-meta/${name}-1.0-0.json`]: JSON.stringify({
        name,
        version: "1.0",
        license,
        url: `https://conda.anaconda.org/conda-forge/win-64/${name}-1.0-0.conda`,
        files,
        extracted_package_dir: dir,
      }),
      ...Object.fromEntries(files.map((f) => [f, `${name}:${f}`])),
    })
  }
  pkg("calculix", "GPL-2.0-or-later", ["Library/bin/ccx.exe"], {
    "info/licenses/LICENSE": "GPL text",
    "info/recipe/build.bat": "make",
    "info/recipe/patches/fix.patch": "--- a",
    "info/about.json": JSON.stringify({
      home: "https://www.dhondt.de/",
      dev_url: "https://github.com/Dhondtguido/CalculiX",
      extra: { remote_url: "https://github.com/conda-forge/calculix-feedstock", sha: "abc123" },
    }),
  })
  pkg("libgcc", "GPL-3.0-only WITH GCC-exception-3.1", ["Library/bin/libgcc_s_seh-1.dll"], {
    "info/about.json": "{}",
  })
  write(prefix, {
    "Library/share/licenses/gcc-libs/RUNTIME.LIBRARY.EXCEPTION": "exception",
  })
  // The exception text ships inside the package's files, as GCC's runtime does.
  const meta = join(prefix, "conda-meta", "libgcc-1.0-0.json")
  const m = JSON.parse(readFileSync(meta, "utf8")) as { files: string[] }
  m.files.push("Library/share/licenses/gcc-libs/RUNTIME.LIBRARY.EXCEPTION")
  writeFileSync(meta, JSON.stringify(m))
  return prefix
}

const manifestOf = (paths: readonly string[]): Manifest => ({
  schema: 1,
  platform: "win-64",
  tools: { ccx: "", python: "", gmsh: "", gmshHelpers: "" },
  versions: { ccx: "", gmsh: "", python: "" },
  source: { lock: "", lockSha256: "", ccx: "conda" },
  systemLibraries: [],
  sizes: { envBytes: 0, freecadStyleBytes: 0, bundleBytes: 0 },
  files: paths.map((path) => ({ path, size: 0, sha256: "" })),
})

describe("the licence bundle", () => {
  it("traces each bundled file to its package and ships texts, recipes and a source offer", () => {
    const prefix = condaPrefix()
    const staged = new Map([
      ["Library/bin/ccx.exe", join(prefix, "Library/bin/ccx.exe")],
      ["Library/bin/libgcc_s_seh-1.dll", join(prefix, "Library/bin/libgcc_s_seh-1.dll")],
    ])
    const records = new Map([[prefix, readCondaRecords(prefix)]])
    const attribution = attribute(origins(staged, [prefix]), records)
    expect(attribution.uncovered).toEqual([])
    const bundle = mkdtempSync(join(tmpdir(), "loadpath-bundle-"))
    const index = writeLicenses(bundle, attribution)
    expect(index.components.map((c) => [c.id, c.files, c.texts, c.recipe])).toEqual([
      [
        "calculix-1.0",
        ["Library/bin/ccx.exe"],
        ["licenses/calculix-1.0/LICENSE"],
        "licenses/calculix-1.0/recipe",
      ],
      // GCC's runtime ships only the exception; the GPL text comes from packaging/licenses.
      [
        "libgcc-1.0",
        ["Library/bin/libgcc_s_seh-1.dll"],
        ["licenses/libgcc-1.0/RUNTIME.LIBRARY.EXCEPTION", "licenses/libgcc-1.0/GPL-3.0-only.txt"],
        null,
      ],
    ])
    expect(existsSync(join(bundle, "licenses/calculix-1.0/recipe/patches/fix.patch"))).toBe(true)
    expect(JSON.parse(readFileSync(join(bundle, LICENSE_INDEX), "utf8"))).toEqual(index)
    const offer = readFileSync(join(bundle, "licenses/SOURCE-OFFER.txt"), "utf8")
    expect(offer).toContain("calculix 1.0 (GPL-2.0-or-later)")
    expect(offer).toContain(
      "conda-forge recipe: https://github.com/conda-forge/calculix-feedstock/tree/abc123/recipe",
    )
    expect(offer).toContain("Written offer")
  })

  it("refuses a bundled file that no package installed", () => {
    const prefix = condaPrefix()
    write(prefix, { "Library/bin/mystery.dll": "?" })
    const staged = new Map([["Library/bin/mystery.dll", join(prefix, "Library/bin/mystery.dll")]])
    const attribution = attribute(
      origins(staged, [prefix]),
      new Map([[prefix, readCondaRecords(prefix)]]),
    )
    expect(attribution.uncovered).toEqual(["Library/bin/mystery.dll"])
    expect(() => writeLicenses(mkdtempSync(join(tmpdir(), "x-")), attribution)).toThrow(
      /mystery\.dll/,
    )
  })

  it("attributes a tool built from source to the component its build names", () => {
    const prefix = mkdtempSync(join(tmpdir(), "loadpath-pastix-"))
    write(prefix, { "bin/ccx": "ccx", LICENSE: "GPL" })
    const component: Component = {
      id: "ccx-pastix",
      name: "CalculiX with PaStiX",
      version: "2.24",
      license: "GPL-2.0-or-later AND LGPL-3.0-or-later",
      home: null,
      source: ["https://www.dhondt.de/ccx_2.24.src.tar.bz2"],
      texts: new Map([["LICENSE", join(prefix, "LICENSE")]]),
      recipe: [],
    }
    const staged = new Map([["bin/ccx", join(prefix, "bin/ccx")]])
    const attribution = attribute(origins(staged, [prefix]), new Map(), [
      { origin: { prefix, rel: "bin/ccx" }, component },
    ])
    expect(attribution.components.map((c) => [c.component.id, c.files])).toEqual([
      ["ccx-pastix", ["bin/ccx"]],
    ])
  })
})

describe("licenseProblems (what verify and afterPack check)", () => {
  const index: LicenseIndex = {
    schema: 1,
    components: [
      {
        id: "gmsh-4.15.2",
        name: "gmsh",
        version: "4.15.2",
        license: "GPL-2.0-or-later",
        home: null,
        source: ["conda package: x"],
        texts: ["licenses/gmsh-4.15.2/LICENSE.txt"],
        recipe: null,
        files: ["Library/bin/gmsh.exe"],
      },
    ],
  }

  it("fails a binary with no licence, and passes Loadpath's own files", () => {
    const manifest = manifestOf([
      "Library/bin/gmsh.exe",
      "Library/bin/unknown.dll",
      "licenses/gmsh-4.15.2/LICENSE.txt",
      "mesher-gmsh/python/common.py",
    ])
    expect(licenseProblems(manifest, index)).toEqual(["Library/bin/unknown.dll has no licence"])
  })

  it("fails a component whose text is missing from the bundle", () => {
    expect(licenseProblems(manifestOf(["Library/bin/gmsh.exe"]), index)).toEqual([
      "licenses/gmsh-4.15.2/LICENSE.txt is missing",
    ])
  })
})

describe("isCopyleft", () => {
  it("knows GPL, LGPL and MPL from permissive licences", () => {
    expect(isCopyleft("GPL-2.0-or-later")).toBe(true)
    expect(isCopyleft("LGPL-2.1-only WITH OCCT-exception-1.0")).toBe(true)
    expect(isCopyleft("GPL-2.0-only OR FTL")).toBe(true)
    expect(isCopyleft("BSD-3-Clause")).toBe(false)
    expect(isCopyleft("MIT")).toBe(false)
  })

  it("puts only copyleft components in the source offer", () => {
    const offer = sourceOffer({
      schema: 1,
      components: [
        {
          id: "numpy-2",
          name: "numpy",
          version: "2",
          license: "BSD-3-Clause",
          home: null,
          source: [],
          texts: ["t"],
          recipe: null,
          files: [],
        },
      ],
    })
    expect(offer).not.toContain("numpy")
  })
})
