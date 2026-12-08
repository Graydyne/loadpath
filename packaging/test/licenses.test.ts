import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import {
  type Component,
  LICENSE_INDEX,
  type LicenseIndex,
  FILE_LICENSES,
  attribute,
  isCopyleft,
  licenseProblems,
  licenseTextProblems,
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
  const root = tempDir("loadpath-lic-")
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
    // conda-forge's calculix links SPOOLES statically; its rendered recipe names the build.
    "info/recipe/rendered_recipe.yaml": [
      "    - name: spooles",
      "      fn: spooles-2.2.0-hfa92662_1006.conda",
      "      url: https://conda.anaconda.org/conda-forge/win-64/spooles-2.2.0-hfa92662_1006.conda",
    ].join("\n"),
    "info/about.json": JSON.stringify({
      home: "https://www.dhondt.de/",
      dev_url: "https://github.com/Dhondtguido/CalculiX",
      extra: { remote_url: "https://github.com/conda-forge/calculix-feedstock", sha: "abc123" },
    }),
  })
  // conda-forge's libgcc also installs libquadmath, under the same licence metadata.
  pkg(
    "libgcc",
    "GPL-3.0-only WITH GCC-exception-3.1",
    ["Library/bin/libgcc_s_seh-1.dll", "Library/bin/libquadmath-0.dll"],
    { "info/about.json": "{}" },
  )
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
  linearSolvers: ["spooles", "iterative-scaling"],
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
    const bundle = tempDir("loadpath-bundle-")
    const index = writeLicenses(bundle, attribution)
    expect(index.components.map((c) => [c.id, c.files, c.texts, c.recipe])).toEqual([
      [
        "calculix-1.0",
        ["Library/bin/ccx.exe"],
        ["licenses/calculix-1.0/LICENSE", "licenses/calculix-1.0/GPL-2.0-only.txt"],
        "licenses/calculix-1.0/recipe",
      ],
      // GCC's runtime ships only the exception; the GPL text comes from packaging/licenses.
      [
        "libgcc-1.0",
        ["Library/bin/libgcc_s_seh-1.dll"],
        ["licenses/libgcc-1.0/RUNTIME.LIBRARY.EXCEPTION", "licenses/libgcc-1.0/GPL-3.0-only.txt"],
        null,
      ],
      [
        "spooles-2.2.0",
        ["Library/bin/ccx.exe"],
        ["licenses/spooles-2.2.0/spooles-public-domain.txt"],
        null,
      ],
    ])
    expect(existsSync(join(bundle, "licenses/calculix-1.0/recipe/patches/fix.patch"))).toBe(true)
    expect(JSON.parse(readFileSync(join(bundle, LICENSE_INDEX), "utf8"))).toEqual(index)
    const offer = readFileSync(join(bundle, "licenses/SOURCE-OFFER.txt"), "utf8")
    expect(offer).toContain("calculix 1.0 (GPL-2.0-only)")
    expect(offer).toContain(
      "conda-forge recipe: https://github.com/conda-forge/calculix-feedstock/tree/abc123/recipe",
    )
    expect(offer).toContain("Written offer")
  })

  it("credits CalculiX under its source headers' GPL-2.0-only, saying conda-forge's metadata differs", () => {
    const prefix = condaPrefix()
    const staged = new Map([["Library/bin/ccx.exe", join(prefix, "Library/bin/ccx.exe")]])
    const { components } = attribute(
      origins(staged, [prefix]),
      new Map([[prefix, readCondaRecords(prefix)]]),
    )
    const calculix = components.find((c) => c.component.name === "calculix")?.component
    expect(calculix?.license).toBe("GPL-2.0-only")
    expect(calculix?.note).toMatch(/conda-forge.*GPL-2\.0-or-later/)
    const spooles = components.find((c) => c.component.id === "spooles-2.2.0")
    expect(spooles?.component.license).toBe("Public Domain")
    expect(spooles?.component.source).toContain(
      "conda package: https://conda.anaconda.org/conda-forge/win-64/spooles-2.2.0-hfa92662_1006.conda",
    )
  })

  it("refuses conda-forge's calculix when its recipe does not say which SPOOLES it links", () => {
    const prefix = condaPrefix()
    const records = readCondaRecords(prefix)
    const calculix = records.find((r) => r.name === "calculix")
    rmSync(join(calculix?.packageDir ?? "", "info/recipe/rendered_recipe.yaml"))
    const staged = new Map([["Library/bin/ccx.exe", join(prefix, "Library/bin/ccx.exe")]])
    expect(() => attribute(origins(staged, [prefix]), new Map([[prefix, records]]))).toThrow(
      /calculix links spooles statically.*rendered_recipe\.yaml/,
    )
  })

  it("says so when the package cache holding the licence texts moved, instead of a missing text", () => {
    const prefix = condaPrefix()
    const records = readCondaRecords(prefix)
    rmSync(records[0]?.packageDir ?? "", { recursive: true })
    const staged = new Map([["Library/bin/ccx.exe", join(prefix, "Library/bin/ccx.exe")]])
    expect(() => attribute(origins(staged, [prefix]), new Map([[prefix, records]]))).toThrow(
      /package cache moved or was cleaned/,
    )
  })

  it("credits libquadmath under GCC's LGPL-2.1-or-later, not its conda package's GPL-3.0", () => {
    expect(FILE_LICENSES.get("libgcc")?.map((f) => [f.name, f.license])).toEqual([
      ["libquadmath", "LGPL-2.1-or-later"],
    ])
    const prefix = condaPrefix()
    const staged = new Map(
      ["Library/bin/libgcc_s_seh-1.dll", "Library/bin/libquadmath-0.dll"].map(
        (rel) => [rel, join(prefix, rel)] as const,
      ),
    )
    const attribution = attribute(
      origins(staged, [prefix]),
      new Map([[prefix, readCondaRecords(prefix)]]),
    )
    const bundle = tempDir("loadpath-bundle-")
    const index = writeLicenses(bundle, attribution)
    expect(index.components.map((c) => [c.id, c.license, c.files, c.texts])).toEqual([
      [
        "libgcc-1.0",
        "GPL-3.0-only WITH GCC-exception-3.1",
        ["Library/bin/libgcc_s_seh-1.dll"],
        ["licenses/libgcc-1.0/RUNTIME.LIBRARY.EXCEPTION", "licenses/libgcc-1.0/GPL-3.0-only.txt"],
      ],
      [
        "libquadmath-1.0",
        "LGPL-2.1-or-later",
        ["Library/bin/libquadmath-0.dll"],
        ["licenses/libquadmath-1.0/LGPL-2.1-only.txt"],
      ],
    ])
    const read = (path: string) =>
      existsSync(join(bundle, path)) ? readFileSync(join(bundle, path), "utf8") : null
    expect(licenseTextProblems(index, read)).toEqual([])
    expect(readFileSync(join(bundle, "licenses/SOURCE-OFFER.txt"), "utf8")).toContain(
      "libquadmath 1.0 (LGPL-2.1-or-later)",
    )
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
    expect(() => writeLicenses(tempDir("loadpath-x-"), attribution)).toThrow(/mystery\.dll/)
  })

  it("covers a tool built from source with every component linked into it", () => {
    const prefix = tempDir("loadpath-pastix-")
    write(prefix, { "bin/ccx": "ccx", GPL: "GPL", LGPL: "LGPL" })
    const component = (id: string, license: string, text: string): Component => ({
      id,
      name: id,
      version: "1",
      license,
      home: null,
      source: [`https://example.org/${id}.tar.gz`],
      texts: new Map([["LICENSE", join(prefix, text)]]),
      recipe: [],
    })
    const staged = new Map([["bin/ccx", join(prefix, "bin/ccx")]])
    const origin = { prefix, rel: "bin/ccx" }
    const attribution = attribute(origins(staged, [prefix]), new Map(), [
      { origin, component: component("calculix", "GPL-2.0-or-later", "GPL") },
      { origin, component: component("pastix", "LGPL-3.0-or-later", "LGPL") },
    ])
    expect(attribution.components.map((c) => [c.component.id, c.files])).toEqual([
      ["calculix", ["bin/ccx"]],
      ["pastix", ["bin/ccx"]],
    ])
  })
})

/** An index with one LGPL-3.0 component that ships `texts`. */
const lgpl = (texts: string[]): LicenseIndex => ({
  schema: 1,
  components: [
    {
      id: "pastix-6.4.0",
      name: "PaStiX",
      version: "6.4.0",
      license: "LGPL-3.0-or-later",
      home: null,
      source: ["https://example.org/pastix.tar.gz"],
      texts,
      recipe: null,
      files: ["bin/ccx"],
    },
  ],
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

  it("fails an LGPL-3.0 component that ships without the GPL-3.0 it supplements", () => {
    const alone = ["licenses/pastix-6.4.0/LICENSE.txt"]
    expect(licenseProblems(manifestOf(["bin/ccx", ...alone]), lgpl(alone))).toEqual([
      "pastix-6.4.0 (LGPL-3.0-or-later) ships no GPL-3.0 text, which the LGPL-3.0 supplements",
    ])
    const both = [...alone, "licenses/pastix-6.4.0/GPL-3.0-only.txt"]
    expect(licenseProblems(manifestOf(["bin/ccx", ...both]), lgpl(both))).toEqual([])
  })

  it("fails a component whose text is missing from the bundle", () => {
    expect(licenseProblems(manifestOf(["Library/bin/gmsh.exe"]), index)).toEqual([
      "licenses/gmsh-4.15.2/LICENSE.txt is missing",
    ])
  })
})

/** An index entry for a library `id` under `license`, with its texts. */
const component = (id: string, license: string, texts: readonly string[]) => ({
  id,
  name: id,
  version: "1",
  license,
  home: null,
  source: ["x"],
  texts: [...texts],
  recipe: null,
  files: [`lib/${id}.dylib`],
})

describe("licenseTextProblems (the texts say the licence each component names)", () => {
  const TEXTS: Record<string, string> = {
    "licenses/spm/LICENSE.txt":
      "CeCILL FREE SOFTWARE LICENSE AGREEMENT\n...\nVersion 2.0 dated 2006-09-05.",
    "licenses/spm/README": "SPM: a sparse matrix package.",
    "licenses/pastix/LICENSE.txt":
      "   GNU LESSER GENERAL PUBLIC LICENSE\n       Version 3, 29 June 2007",
    "licenses/pastix/GPL-3.0-only.txt": "GNU GENERAL PUBLIC LICENSE\n Version 3, 29 June 2007",
    "licenses/gmp/COPYING.LESSERv3": "GNU LESSER GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007",
    "licenses/scotch/LICENSE": "CeCILL-C FREE SOFTWARE LICENSE AGREEMENT",
    "licenses/zlib/LICENSE": "zlib License",
  }
  const read = (path: string) => TEXTS[path] ?? null
  const problemsOf = (...components: ReturnType<typeof component>[]) =>
    licenseTextProblems({ schema: 1, components }, read)

  it("passes components whose texts are the licences they name", () => {
    expect(
      problemsOf(
        component("spm", "CECILL-2.0", ["licenses/spm/LICENSE.txt"]),
        component("pastix", "LGPL-3.0-or-later", [
          "licenses/pastix/LICENSE.txt",
          "licenses/pastix/GPL-3.0-only.txt",
        ]),
        component("scotch", "CECILL-C", ["licenses/scotch/LICENSE"]),
        component("zlib", "Zlib", ["licenses/zlib/LICENSE"]),
      ),
    ).toEqual([])
  })

  it("fails a shipped library whose texts leave out the copyleft licence it names", () => {
    expect(problemsOf(component("spm", "CECILL-2.0", ["licenses/spm/README"]))).toEqual([
      "spm (CECILL-2.0) ships no text of the CeCILL 2.0 licence",
    ])
  })

  it("needs the texts of one alternative of an OR, all of an AND", () => {
    const gmp = ["licenses/gmp/COPYING.LESSERv3", "licenses/pastix/GPL-3.0-only.txt"]
    expect(problemsOf(component("gmp", "GPL-2.0-or-later OR LGPL-3.0-or-later", gmp))).toEqual([])
    expect(
      problemsOf(
        component("both", "LGPL-3.0-only AND CECILL-2.0", ["licenses/pastix/LICENSE.txt"]),
      ),
    ).toEqual(["both (LGPL-3.0-only AND CECILL-2.0) ships no text of the CeCILL 2.0 licence"])
  })

  it("fails a copyleft licence it has no way to recognise, so a new one gets a rule", () => {
    expect(problemsOf(component("eclipse", "EPL-2.0", ["licenses/zlib/LICENSE"]))).toEqual([
      "eclipse (EPL-2.0): no rule recognises the text of EPL-2.0; add one to LICENSE_TITLES in packaging/src/licenses.ts",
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
