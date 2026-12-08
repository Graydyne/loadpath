import { createRequire } from "node:module"
import { mergeMacFeeds } from "@loadpath/packaging/merge-update-yml"
import { describe, expect, it } from "vitest"

/*
 * A two-arch release's merged latest-mac.yml, read by the electron-updater the app ships, the way
 * MacUpdater.doDownloadUpdate reads it: parse, resolve the files against the release, keep the
 * Mac's arch (filterFilesForArch), pick the zip (findFile). Each Mac must get its own build.
 */

interface ResolvedFile {
  readonly url: URL
  readonly info: { readonly url: string }
}
interface UpdaterInternals {
  readonly parseUpdateInfo: (raw: string, file: string, url: URL) => unknown
  readonly resolveFiles: (info: unknown, base: URL) => ResolvedFile[]
  readonly findFile: (
    files: readonly ResolvedFile[],
    extension: string,
    not: readonly string[],
  ) => ResolvedFile | null
}
interface MacUpdaterClass {
  readonly filterFilesForArch: (
    files: readonly ResolvedFile[],
    isArm64Mac: boolean,
  ) => ResolvedFile[]
}

const require = createRequire(import.meta.url)
const provider = require("electron-updater/out/providers/Provider") as UpdaterInternals
const { MacUpdater } = require("electron-updater/out/MacUpdater") as {
  MacUpdater: MacUpdaterClass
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
  const info = provider.parseUpdateInfo(yml, "latest-mac.yml", new URL("latest-mac.yml", release))
  const files = MacUpdater.filterFilesForArch(provider.resolveFiles(info, release), isArm64Mac)
  return provider.findFile(files, "zip", ["pkg", "dmg"])?.info.url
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
    const info = provider.parseUpdateInfo(merged, "latest-mac.yml", release)
    expect(info).toMatchObject({ version: "0.2.0", releaseDate: "2026-12-07T20:00:00.000Z" })
  })

  it("fails on an Intel Mac with an arm64-only feed, which is why the feeds merge", () => {
    expect(() => zipFor(feed("arm64"), false)).toThrow(/No files provided/)
  })
})
