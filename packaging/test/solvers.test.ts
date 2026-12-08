import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { lockedVersion } from "../src/build.ts"
import { disagreements, envLockPath, lockedUrls, packageOf } from "../src/lock.ts"
import { PLATFORMS } from "../src/platform.ts"
import {
  CCX_BUILDS,
  type Licence,
  PASTIX_LICENCE,
  PASTIX_NOT_BUILT,
  PASTIX_SOURCE_PLATFORMS,
  bundledSolvers,
  ccxBuildFor,
  pastixBundleRefusal,
} from "../src/solvers.ts"
import type { Manifest } from "../src/manifest.ts"
import { verifySolvers } from "../src/verify.ts"

const DOC = join(import.meta.dirname, "..", "..", "docs", "exemplars", "freecad-bundle.md")

const NAMES = { pastix: "PaStiX", spooles: "SPOOLES", "iterative-scaling": "iterative scaling" }

/** The cells of the doc table's row for a platform. */
const docRow = (platform: string): string[] => {
  const line = readFileSync(DOC, "utf8")
    .split("\n")
    .find((l) => l.startsWith(`| ${platform} `))
  return (line ?? "")
    .split("|")
    .map((cell) => cell.trim())
    .slice(1, -1)
}

/** A macOS arm64 bundle's manifest, as far as the solver check reads it. */
const bundle = (linearSolvers: readonly string[]) =>
  ({ platform: "osx-arm64", linearSolvers }) as unknown as Manifest

describe("the solver per platform", () => {
  it.each(PLATFORMS)("%s: the docs' table says what solvers.ts ships", (p) => {
    const [, , build, solvers, why] = docRow(p)
    expect(build).toBe(CCX_BUILDS[p].kind === "pastix" ? "PaStiX build" : "conda-forge calculix")
    expect(solvers).toBe(
      bundledSolvers(p)
        .map((s) => NAMES[s])
        .join(", "),
    )
    const planned = CCX_BUILDS[p]
    expect(why).toBe(planned.kind === "conda" ? planned.why : "")
  })

  it.each(PASTIX_SOURCE_PLATFORMS)(
    "%s: the PaStiX build's libraries and compilers are locked",
    (p) => {
      for (const env of ["ccx-pastix", "ccx-pastix-build"] as const) {
        const lock = readFileSync(envLockPath(env, p), "utf8")
        const urls = lock.split("\n").filter((l) => l.startsWith("https://"))
        expect(urls.length).toBeGreaterThan(0)
        for (const url of urls) {
          expect(url).toMatch(
            new RegExp(
              `^https://conda\\.anaconda\\.org/conda-forge/(${p}|noarch)/.+#[0-9a-f]{32}$`,
            ),
          )
        }
      }
      const runtime = readFileSync(envLockPath("ccx-pastix", p), "utf8")
      expect(lockedVersion(runtime, "libscotch")).toMatch(/^7\.0\./)
      expect(lockedVersion(runtime, "spooles")).toBe("2.2.0")
      expect(lockedVersion(runtime, "libopenblas")).toBe("0.3.34")
    },
  )

  it.each(PASTIX_SOURCE_PLATFORMS)(
    "%s: the PaStiX build's libraries are the tools lock's builds wherever both have one",
    (p) => {
      const pastix = lockedUrls(readFileSync(envLockPath("ccx-pastix", p), "utf8"))
      const tools = lockedUrls(readFileSync(envLockPath("tools", p), "utf8"))
      expect(disagreements(pastix, tools)).toEqual([])
    },
  )

  it("reads a package's name, version and build from its URL, and finds two builds of one", () => {
    const base = "https://conda.anaconda.org/conda-forge/osx-arm64"
    expect(packageOf(`${base}/python-gmsh-4.15.2-h1_0.conda`)).toEqual({
      name: "python-gmsh",
      version: "4.15.2",
      build: "h1_0",
    })
    expect(
      disagreements(
        [`${base}/libzlib-1.3.2-hd9a3630_4.conda`, `${base}/spooles-2.2.0-h3810f48_1006.conda`],
        [`${base}/libzlib-1.3.2-h8088a28_3.conda`],
      ),
    ).toEqual([
      `libzlib: ${base}/libzlib-1.3.2-hd9a3630_4.conda vs ${base}/libzlib-1.3.2-h8088a28_3.conda`,
    ])
  })

  it("has no PaStiX locks for a platform the PaStiX script cannot build on", () => {
    const conda = PLATFORMS.filter((p) => !PASTIX_SOURCE_PLATFORMS.includes(p))
    for (const p of conda) expect(existsSync(envLockPath("ccx-pastix", p))).toBe(false)
  })

  // The founder's decision (docs/specs/DECISIONS.md, 2026-12-07): installers ship the PaStiX
  // ccx wherever scripts/build-ccx-pastix.sh builds, with SPOOLES inside it as the fallback.
  it.each(PLATFORMS)("%s: the installer ships the PaStiX ccx wherever it is built", (p) => {
    expect(PASTIX_LICENCE.status).toBe("cleared")
    const pastix = PASTIX_SOURCE_PLATFORMS.includes(p) && PASTIX_NOT_BUILT[p] === undefined
    expect(CCX_BUILDS[p].kind).toBe(pastix ? "pastix" : "conda")
    expect(bundledSolvers(p)).toEqual(
      pastix ? ["pastix", "spooles", "iterative-scaling"] : ["spooles", "iterative-scaling"],
    )
  })

  // The script builds on its own platform only, and the Apple-silicon Mac that makes the
  // installers cannot run x86_64 code without Rosetta: the Intel build ships SPOOLES until an
  // x86_64 PaStiX ccx exists, and says so.
  it("ships conda's ccx on osx-64 until its PaStiX build is made, naming why", () => {
    expect(CCX_BUILDS["osx-64"]).toEqual({ kind: "conda", why: PASTIX_NOT_BUILT["osx-64"] })
    expect(PASTIX_NOT_BUILT["osx-64"]).toMatch(/Intel Mac/)
    expect(ccxBuildFor("osx-64", PASTIX_LICENCE, {})).toEqual({ kind: "pastix" })
  })

  it("names the licence question as the reason, and refuses a PaStiX bundle with it", () => {
    const blocked: Licence = { status: "blocked", reason: "CalculiX GPL-2.0-only vs LGPL" }
    expect(ccxBuildFor("osx-arm64", blocked)).toEqual({
      kind: "conda",
      why: "PaStiX build blocked: CalculiX GPL-2.0-only vs LGPL",
    })
    expect(pastixBundleRefusal(blocked)).toMatch(/CalculiX GPL-2\.0-only vs LGPL/)
  })

  it("ships PaStiX where it builds once the licence is cleared, and never on win-64", () => {
    const cleared: Licence = { status: "cleared", by: "upstream confirmation" }
    for (const p of PASTIX_SOURCE_PLATFORMS)
      expect(ccxBuildFor(p, cleared, {})).toEqual({ kind: "pastix" })
    expect(ccxBuildFor("win-64", cleared).kind).toBe("conda")
    expect(pastixBundleRefusal(cleared)).toBeNull()
  })

  it("verifies a PaStiX bundle on osx-arm64 and refuses one that left PaStiX out", () => {
    expect(verifySolvers(bundle(["pastix", "spooles", "iterative-scaling"])).ok).toBe(true)
    const conda = verifySolvers(bundle(["spooles", "iterative-scaling"]))
    expect(conda.ok).toBe(false)
    expect(conda.detail).toContain("ships pastix, spooles, iterative-scaling")
  })
})
