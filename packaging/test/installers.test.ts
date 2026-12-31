import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { INSTALLERS, builtInstaller, clearOtherReleases, installerName } from "../src/installers.ts"

// The folder every platform's installers share was never emptied, and the checks took the first
// file with the right ending: "0.1.16" sorts before "0.1.17", so a release could be checked, and
// its checksums written, over the DMG of the one before it.

const folder = (files: Readonly<Record<string, string>>) => {
  const dir = tempDir("loadpath-installers-")
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}

describe("the folder installers are built into", () => {
  it("gives a check this version's file, never another's", () => {
    const dir = folder({
      "Loadpath-0.1.16-arm64.dmg": "old",
      "Loadpath-0.1.17-beta.1-arm64.dmg": "beta",
      "Loadpath-0.1.17-arm64.dmg": "new",
      "Loadpath-0.1.16-arm64.zip": "old",
    })
    expect(builtInstaller(dir, "0.1.17", "dmg-arm64")).toBe(join(dir, "Loadpath-0.1.17-arm64.dmg"))
    expect(builtInstaller(dir, "0.1.17", "zip-arm64")).toBeNull()
  })

  it("loses every other release's files when a build starts, and nothing else", () => {
    const dir = folder({
      "Loadpath-0.1.16-arm64.dmg": "",
      "Loadpath-0.1.16-arm64.dmg.blockmap": "",
      "Loadpath-Setup-0.1.16-x64.exe": "",
      "loadpath_0.1.16_amd64.deb": "",
      "Loadpath-0.1.17-beta.1-arm64.zip": "",
      // Copies and sums with no version of their own: written again from this release's files.
      "Loadpath-arm64.dmg": "",
      SHA256SUMS: "",
      "latest-mac-x64.yml": "version: 0.1.16\n",
      "latest-linux.yml": "version: 0.1.17\n",
      // Earlier platforms of this same release.
      "loadpath_0.1.17_amd64.deb": "",
      "Loadpath-0.1.17-arm64.zip": "",
      "Loadpath-0.1.17-arm64.zip.blockmap": "",
      "notes.txt": "a person's own",
    })
    mkdirSync(join(dir, "mac-arm64"))
    clearOtherReleases(dir, "0.1.17")
    expect(readdirSync(dir).toSorted()).toEqual([
      "Loadpath-0.1.17-arm64.zip",
      "Loadpath-0.1.17-arm64.zip.blockmap",
      "latest-linux.yml",
      "loadpath_0.1.17_amd64.deb",
      "mac-arm64",
      "notes.txt",
    ])
  })

  it("may not be there yet", () => {
    const dir = join(tempDir("loadpath-installers-"), "none")
    expect(clearOtherReleases(dir, "0.1.17")).toEqual([])
    expect(existsSync(dir)).toBe(false)
  })

  it("names each installer as electron-builder's config does", () => {
    const { build } = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../apps/desktop/package.json"), "utf8"),
    ) as { build: Record<string, { artifactName: string }> & { productName: string } }
    const named = (target: string, arch: string, ext: string) =>
      (build[target]?.artifactName ?? "")
        .replace("${productName}", build.productName)
        .replace("${version}", "1.2.3")
        .replace("${arch}", arch)
        .replace("${ext}", ext)
    expect(INSTALLERS.map((kind) => installerName("1.2.3", kind)).toSorted()).toEqual(
      [
        named("mac", "arm64", "dmg"),
        named("mac", "x64", "dmg"),
        named("mac", "arm64", "zip"),
        named("mac", "x64", "zip"),
        named("linux", "x86_64", "AppImage"),
        named("deb", "x64", "deb"),
        named("nsis", "x64", "exe"),
        named("portable", "x64", "exe"),
      ].toSorted(),
    )
  })

  it("is cleared before release.ts builds anything into it", () => {
    const release = readFileSync(join(import.meta.dirname, "../src/release.ts"), "utf8")
    const cleared = release.indexOf("clearOtherReleases(INSTALLERS_DIR, version)")
    expect(cleared).toBeGreaterThan(0)
    expect(cleared).toBeLessThan(release.indexOf('step("installer"'))
  })

  it("is searched only by installerName, never for a file with the right ending", () => {
    const src = join(import.meta.dirname, "../src")
    const found = readdirSync(src).filter((f) =>
      /readdirSync\(INSTALLERS_DIR\)/.test(readFileSync(join(src, f), "utf8")),
    )
    expect(found).toEqual([])
  })
})
