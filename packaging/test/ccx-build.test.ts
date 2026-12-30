import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import {
  buildInputs,
  bundledCcxKind,
  ccxComponents,
  chooseCcx,
  inputsDigest,
} from "../src/ccx-build.ts"
import { RECORD_DIR } from "../src/layout.ts"
import { readCondaRecords, sourceOffer } from "../src/licenses.ts"
import { machO } from "./fixtures.ts"

const write = (root: string, files: Record<string, string | Buffer>) => {
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), data)
  }
}

const SCRIPT = [
  "CCX_VERSION=2.24",
  "CCX_SHA256=aaaa",
  "PASTIX_VERSION=6.4.0",
  "PASTIX_SHA256=bbbb",
  "",
].join("\n")

/** A repo with the build's inputs, and a prefix the script built from them for osx-arm64. */
const builtPrefix = (staticLibs: readonly string[]) => {
  const root = tempDir("loadpath-ccx-build-")
  const repo = join(root, "repo")
  const prefix = join(root, "ccx-pastix")
  write(repo, {
    "packaging/env/locks/ccx-pastix-osx-arm64.txt": "@EXPLICIT\n",
    "packaging/env/locks/ccx-pastix-build-osx-arm64.txt": "@EXPLICIT\n",
    "scripts/build-ccx-pastix.sh": SCRIPT,
    "scripts/pinned-source.sh": "#!/usr/bin/env bash\n",
    "scripts/patches/ccx-2.24-pastix-ldlt.patch": "--- a\n",
  })
  // SPOOLES comes from a conda package; its static library is linked into ccx. The package cache
  // it was installed from is gone, as after a micromamba upgrade: the record has all it needs.
  write(prefix, {
    "bin/ccx": "ccx",
    "lib/spooles.a": "archive",
    "conda-meta/spooles-2.2.0-1006.json": JSON.stringify({
      name: "spooles",
      version: "2.2.0",
      license: "Public Domain",
      url: "https://conda.anaconda.org/conda-forge/osx-arm64/spooles-2.2.0-1006.conda",
      files: ["lib/spooles.a"],
      extracted_package_dir: join(root, "deleted-cache", "spooles-2.2.0-1006"),
    }),
    [`${RECORD_DIR}/packages/spooles-2.2.0-1006/info/licenses/LICENSE`]: "public domain",
    [`${RECORD_DIR}/packages/spooles-2.2.0-1006/info/about.json`]: "{}",
    [`${RECORD_DIR}/platform`]: "osx-arm64\n",
    [`${RECORD_DIR}/inputs.sha256`]: inputsDigest(repo, "osx-arm64"),
    [`${RECORD_DIR}/static-libs.txt`]: `${staticLibs.join("\n")}\n`,
    [`${RECORD_DIR}/licenses/CalculiX-gpl-2.0.txt`]: "GPL-2.0",
    [`${RECORD_DIR}/licenses/PaStiX-LICENSE.txt`]: "LGPL-3.0",
    [`${RECORD_DIR}/licenses/SPM-LICENSE.txt`]: "CeCILL 2.0",
    [`${RECORD_DIR}/source/ccx_2.24.src.tar.bz2`]: "calculix source",
    [`${RECORD_DIR}/source/pastix-6.4.0.tar.gz`]: "pastix and spm source",
  })
  return { repo, prefix, records: readCondaRecords(prefix) }
}

const LINKED = ["lib/libpastix.a", "lib/libpastix_kernels.a", "lib/libspm.a", "lib/spooles.a"]

describe("the PaStiX ccx's licence components", () => {
  it("covers ccx with CalculiX and every library linked into it, each under its own licence", () => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    const components = ccxComponents(prefix, "osx-arm64", repo, records)
    expect(components.map((c) => [c.id, c.license])).toEqual([
      ["calculix-2.24-pastix", "GPL-2.0-only"],
      ["pastix-6.4.0", "LGPL-3.0-or-later"],
      ["spm-6.4.0", "CECILL-2.0"],
      ["spooles-2.2.0", "Public Domain"],
    ])
    // The LGPL-3.0 ships with the GPL-3.0 it adds permissions to.
    expect([...(components[1]?.texts.keys() ?? [])]).toEqual([
      "LICENSE.txt",
      "LGPL-3.0-only.txt",
      "GPL-3.0-only.txt",
    ])
    expect(components[0]?.source[0]).toBe(
      "https://www.dhondt.de/ccx_2.24.src.tar.bz2 (sha256 aaaa)",
    )
  })

  it("ships the complete source of ccx with its recipe: CalculiX, and PaStiX with SPM inside", () => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    const [calculix] = ccxComponents(prefix, "osx-arm64", repo, records)
    expect(calculix?.recipe.map((f) => f.split("/").slice(-2).join("/"))).toEqual([
      "locks/ccx-pastix-osx-arm64.txt",
      "locks/ccx-pastix-build-osx-arm64.txt",
      "scripts/build-ccx-pastix.sh",
      "scripts/pinned-source.sh",
      "patches/ccx-2.24-pastix-ldlt.patch",
      "source/ccx_2.24.src.tar.bz2",
      "source/pastix-6.4.0.tar.gz",
    ])
    expect(calculix?.source).toContain(
      "the source tarballs of CalculiX and of PaStiX (with SPM) ship in recipe/ too",
    )
  })

  it("refuses a build whose record lacks the source tarballs", () => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    rmSync(join(prefix, RECORD_DIR, "source", "pastix-6.4.0.tar.gz"))
    expect(() => ccxComponents(prefix, "osx-arm64", repo, records)).toThrow(
      /pastix-6\.4\.0\.tar\.gz is missing: rerun scripts\/build-ccx-pastix\.sh/,
    )
  })

  it("tells the source offer how to rebuild ccx with your own PaStiX (LGPL-3.0 section 4)", () => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    const pastix = ccxComponents(prefix, "osx-arm64", repo, records)[1]
    const offer = sourceOffer({
      schema: 1,
      components: [
        {
          id: pastix?.id ?? "",
          name: pastix?.name ?? "",
          version: "6.4.0",
          license: pastix?.license ?? "",
          home: null,
          source: pastix?.source ?? [],
          texts: ["t"],
          recipe: null,
          files: ["bin/ccx"],
        },
      ],
    })
    expect(offer).toContain("To use your own or a modified PaStiX")
    expect(offer).toContain("scripts/build-ccx-pastix.sh --prefix <folder>")
    expect(offer).toContain("LOADPATH_CCX=<folder>/bin/ccx")
  })

  it("refuses a static library that has no licence entry", () => {
    const { repo, prefix, records } = builtPrefix([...LINKED, "lib/libmystery.a"])
    expect(() => ccxComponents(prefix, "osx-arm64", repo, records)).toThrow(
      /static libraries with no licence entry: lib\/libmystery\.a/,
    )
  })

  it.each([
    ["the script changed", { "scripts/build-ccx-pastix.sh": `${SCRIPT}# edited\n` }],
    ["a patch was added", { "scripts/patches/pastix-6.4.0-new.patch": "--- b\n" }],
  ])("refuses a build made before %s", (_, edit) => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    write(repo, edit)
    expect(() => ccxComponents(prefix, "osx-arm64", repo, records)).toThrow(/changed since/)
  })

  it("ships every patch in the recipe", () => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    write(repo, { "scripts/patches/pastix-6.4.0-new.patch": "--- b\n" })
    write(prefix, { [`${RECORD_DIR}/inputs.sha256`]: inputsDigest(repo, "osx-arm64") })
    const recipe = ccxComponents(prefix, "osx-arm64", repo, records)[0]?.recipe ?? []
    const fromRepo = recipe.filter((f) => f.startsWith(repo))
    expect(fromRepo.map((f) => f.slice(repo.length + 1))).toEqual(buildInputs(repo, "osx-arm64"))
    expect(recipe.some((f) => f.endsWith("pastix-6.4.0-new.patch"))).toBe(true)
  })

  it("refuses a build made for another platform", () => {
    const { repo, prefix, records } = builtPrefix(LINKED)
    expect(() => ccxComponents(prefix, "osx-64", repo, records)).toThrow(
      /built for osx-arm64, not osx-64/,
    )
  })
})

describe("which ccx build.ts bundles", () => {
  it("refuses a PaStiX build while its licence is blocked, naming the reason", () => {
    const { prefix } = builtPrefix(LINKED)
    expect(() =>
      bundledCcxKind(prefix, { status: "blocked", reason: "GPL-2.0-only vs LGPL-3.0" }),
    ).toThrow(/may not ship the PaStiX ccx: GPL-2\.0-only vs LGPL-3\.0/)
  })

  it("bundles a PaStiX build once the licence is cleared, and conda's ccx otherwise", () => {
    const { prefix } = builtPrefix(LINKED)
    expect(bundledCcxKind(prefix, { status: "cleared", by: "upstream" })).toBe("pastix")
    expect(bundledCcxKind(null, { status: "blocked", reason: "x" })).toBe("conda")
  })
})

describe("the ccx a build takes when solvers.ts plans the PaStiX ccx", () => {
  const PASTIX = { kind: "pastix" } as const
  const choose = (repo: string, prefix: string) =>
    chooseCcx({ p: "osx-arm64", planned: PASTIX, explicit: null, pastixPrefix: prefix, repo })

  it("takes the recorded, current build", () => {
    const { repo, prefix } = builtPrefix(LINKED)
    write(prefix, {
      "bin/ccx": machO({ executable: true, rpaths: ["@loader_path/../lib"], minOs: 0x000b0000 }),
    })
    expect(choose(repo, prefix)).toEqual({ kind: "pastix", prefix })
  })

  it("stops at once when the prefix has no build record, saying how to build one", () => {
    const { repo, prefix } = builtPrefix(LINKED)
    rmSync(join(prefix, RECORD_DIR), { recursive: true })
    expect(() => choose(repo, prefix)).toThrow(/no build record.*scripts\/build-ccx-pastix\.sh/s)
  })

  it("stops at once when its ccx needs a newer macOS than the installers support", () => {
    const { repo, prefix } = builtPrefix(LINKED)
    write(prefix, {
      "bin/ccx": machO({ executable: true, rpaths: ["@loader_path/../lib"], minOs: 0x000f0000 }),
    })
    expect(() => choose(repo, prefix)).toThrow(
      /needs macOS 15\.0.*oldest.*11\.0.*scripts\/build-ccx-pastix\.sh/s,
    )
  })

  it("stops at once when the prefix has no ccx at all", () => {
    const { repo, prefix } = builtPrefix(LINKED)
    rmSync(join(prefix, "bin", "ccx"))
    expect(() => choose(repo, prefix)).toThrow(
      /bin\/ccx is missing.*scripts\/build-ccx-pastix\.sh/s,
    )
  })

  it.each([
    ["a package's licence texts", "packages/spooles-2.2.0-1006"],
    ["CalculiX's licence", "licenses/CalculiX-gpl-2.0.txt"],
    ["PaStiX's source", "source/pastix-6.4.0.tar.gz"],
  ])("stops at once when the record lacks %s, saying what to rebuild", (_, lost) => {
    const { repo, prefix } = builtPrefix(LINKED)
    write(prefix, {
      "bin/ccx": machO({ executable: true, rpaths: ["@loader_path/../lib"], minOs: 0x000b0000 }),
    })
    rmSync(join(prefix, RECORD_DIR, lost), { recursive: true })
    const problem = (explicit: string | null) => () =>
      chooseCcx({ p: "osx-arm64", planned: PASTIX, explicit, pastixPrefix: prefix, repo })
    expect(problem(null)).toThrow(`${lost.split("/").at(-1)}`)
    expect(problem(null)).toThrow(/is missing.*Build it with scripts\/build-ccx-pastix\.sh/s)
    expect(problem(prefix)).toThrow(/is missing.*scripts\/build-ccx-pastix\.sh/s)
  })

  it("takes conda's ccx from the lock's env when solvers.ts plans it", () => {
    const { repo, prefix } = builtPrefix(LINKED)
    expect(
      chooseCcx({
        p: "win-64",
        planned: { kind: "conda", why: "no PaStiX" },
        explicit: null,
        pastixPrefix: prefix,
        repo,
      }),
    ).toEqual({ kind: "conda", prefix: null })
  })

  it("bundles an explicit --ccx as it is, whatever solvers.ts plans", () => {
    const { repo, prefix } = builtPrefix(LINKED)
    rmSync(join(prefix, RECORD_DIR), { recursive: true })
    expect(
      chooseCcx({ p: "osx-arm64", planned: PASTIX, explicit: prefix, pastixPrefix: prefix, repo }),
    ).toEqual({ kind: "conda", prefix })
  })
})
