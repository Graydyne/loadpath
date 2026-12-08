import type { ResolvedUpdateFileInfo } from "electron-updater"
import { MacUpdater } from "electron-updater/out/MacUpdater"
import { findFile, parseUpdateInfo, resolveFiles } from "electron-updater/out/providers/Provider"
import { mergeMacFeeds } from "@loadpath/packaging/merge-update-yml"
import { describe, expect, it } from "vitest"

/*
 * A two-arch release's merged latest-mac.yml, read by the electron-updater the app ships, the way
 * MacUpdater.doDownloadUpdate reads it: parse, resolve the files against the release, keep the
 * Mac's arch (filterFilesForArch), pick the zip (findFile). Each Mac must get its own build.
 */

/** MacUpdater's own arch filter, protected in its types. */
class ArchFilter extends MacUpdater {
  static readonly forArch = (files: ResolvedUpdateFileInfo[], isArm64Mac: boolean) =>
    MacUpdater.filterFilesForArch(files, isArm64Mac)
}

const feed = (arch: "arm64" | "x64") => `version: 0.2.0
files:
  - url: Loadpath-0.2.0-${arch}.zip
    sha512: ${arch}zipsha==
    size: 213033645
  - url: Loadpath-0.2.0-${arch}.dmg
    sha512: ${arch}dmgsha==
    size: 219647877
path: Loadpath-0.2.0-${arch}.zip
sha512: ${arch}zipsha==
releaseDate: '2026-12-07T20:00:00.000Z'
`

const release = new URL("https://github.com/Graydyne/loadpath/releases/download/v0.2.0/")

/** The zip electron-updater downloads from this feed on a Mac of this kind. */
const zipFor = (yml: string, isArm64Mac: boolean): string | undefined => {
  const info = parseUpdateInfo(yml, "latest-mac.yml", new URL("latest-mac.yml", release))
  const files = ArchFilter.forArch(resolveFiles(info, release), isArm64Mac)
  return findFile(files, "zip", ["pkg", "dmg"])?.info.url
}

describe("a two-arch release's update feed", () => {
  const merged = mergeMacFeeds(feed("arm64"), feed("x64"))

  it("gives an Apple-silicon Mac the arm64 zip, also when the running app is x64 under Rosetta", () => {
    // electron-updater counts Rosetta (sysctl.proc_translated) as an arm64 Mac.
    expect(zipFor(merged, true)).toBe("Loadpath-0.2.0-arm64.zip")
  })

  it("gives an Intel Mac the x64 zip", () => {
    expect(zipFor(merged, false)).toBe("Loadpath-0.2.0-x64.zip")
  })

  it("reads back as electron-builder's own feed does, the release date a string", () => {
    const info = parseUpdateInfo(merged, "latest-mac.yml", release)
    expect(info).toMatchObject({ version: "0.2.0", releaseDate: "2026-12-07T20:00:00.000Z" })
  })

  it("fails on an Intel Mac with an arm64-only feed, which is why the feeds merge", () => {
    expect(() => zipFor(feed("arm64"), false)).toThrow(/No files provided/)
  })
})
