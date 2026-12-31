import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { lockedVersion } from "../src/build.ts"
import {
  DEV_PLATFORMS,
  envLockPath,
  lockPath,
  lockedUrls,
  packageOf,
  parseDryRun,
  toExplicit,
} from "../src/lock.ts"
import { PLATFORMS } from "../src/platform.ts"

describe("lock files", () => {
  it("writes micromamba's solve as an explicit file in link order", () => {
    const packages = parseDryRun(
      JSON.stringify({
        actions: {
          LINK: [
            {
              url: "https://conda.anaconda.org/conda-forge/osx-arm64/a-1.0-h1_0.conda",
              md5: "0".repeat(32),
            },
            {
              url: "https://conda.anaconda.org/conda-forge/osx-arm64/b-2.0-h2_0.conda",
              md5: "f".repeat(32),
            },
          ],
        },
      }),
    )
    expect(toExplicit("osx-arm64", packages).split("\n").slice(1)).toEqual([
      "# platform: osx-arm64",
      "@EXPLICIT",
      `https://conda.anaconda.org/conda-forge/osx-arm64/a-1.0-h1_0.conda#${"0".repeat(32)}`,
      `https://conda.anaconda.org/conda-forge/osx-arm64/b-2.0-h2_0.conda#${"f".repeat(32)}`,
      "",
    ])
  })

  it("refuses a solve entry without an md5", () => {
    expect(() => parseDryRun(JSON.stringify({ actions: { LINK: [{ url: "x" }] } }))).toThrow(
      /without url and md5/,
    )
  })

  it.each(PLATFORMS)("pins the spec's tools for %s, every package with an md5", (p) => {
    const lock = readFileSync(lockPath(p), "utf8")
    expect(lock).toContain(`# platform: ${p}`)
    for (const line of lock.split("\n").filter((l) => l.startsWith("https://"))) {
      expect(line).toMatch(
        new RegExp(`^https://conda\\.anaconda\\.org/conda-forge/(${p}|noarch)/.+#[0-9a-f]{32}$`),
      )
    }
    expect(lockedVersion(lock, "calculix")).toBe("2.24")
    expect(lockedVersion(lock, "gmsh")).toBe("4.15.2")
    expect(lockedVersion(lock, "python")).toMatch(/^3\.12\./)
    expect(lockedVersion(lock, "python-gmsh")).toBe("4.15.2")
  })

  // Tests and benchmarks run on the dev tools, installers ship the others: a difference in any of
  // these packages would check numbers nobody gets.
  it.each(DEV_PLATFORMS)("gives a %s checkout the solver and mesher the installers ship", (p) => {
    const numeric = ["calculix", "gmsh", "python-gmsh", "occt", "libopenblas", "numpy", "python"]
    const builds = (lock: string) =>
      lockedUrls(readFileSync(lock, "utf8")).filter((url) => numeric.includes(packageOf(url).name))
    const dev = builds(envLockPath("dev", p))
    expect(dev).toHaveLength(numeric.length)
    expect(dev.toSorted()).toEqual(builds(lockPath(p)).toSorted())
  })
})
