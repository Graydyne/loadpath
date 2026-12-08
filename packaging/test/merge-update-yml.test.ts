import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { load as parse } from "js-yaml"
import { collectMacFeed, mergeMacFeeds } from "../src/merge-update-yml.ts"

// A release offers an Apple-silicon and an Intel build; its one latest-mac.yml must name both, or
// every Mac of the missing arch is offered nothing (or, worse, the other arch's app).

/** latest-mac.yml as electron-builder 26.18 writes it for one arch (zip first, path on the zip). */
const feed = (arch: "arm64" | "x64", version = "0.2.0", extra = "") => `version: ${version}
files:
  - url: Loadpath-${version}-${arch}.zip
    sha512: ${arch}zipsha==
    size: 213033645
  - url: Loadpath-${version}-${arch}.dmg
    sha512: ${arch}dmgsha==
    size: 219647877
path: Loadpath-${version}-${arch}.zip
sha512: ${arch}zipsha==
${extra}releaseDate: '2026-12-07T20:0${arch === "x64" ? 1 : 2}:00.000Z'
`

describe("mergeMacFeeds", () => {
  it("names both arches' files, as electron-builder does for a two-arch run", () => {
    const merged = parse(mergeMacFeeds(feed("arm64"), feed("x64")))
    expect(merged).toEqual({
      version: "0.2.0",
      files: [
        { url: "Loadpath-0.2.0-x64.zip", sha512: "x64zipsha==", size: 213033645 },
        { url: "Loadpath-0.2.0-arm64.zip", sha512: "arm64zipsha==", size: 213033645 },
        { url: "Loadpath-0.2.0-x64.dmg", sha512: "x64dmgsha==", size: 219647877 },
        { url: "Loadpath-0.2.0-arm64.dmg", sha512: "arm64dmgsha==", size: 219647877 },
      ],
      path: "Loadpath-0.2.0-x64.zip",
      sha512: "x64zipsha==",
      releaseDate: "2026-12-07T20:02:00.000Z",
    })
  })

  it("gives the same result whichever feed comes first", () => {
    expect(mergeMacFeeds(feed("x64"), feed("arm64"))).toBe(
      mergeMacFeeds(feed("arm64"), feed("x64")),
    )
  })

  it("keeps what both feeds share, and refuses feeds that differ in it", () => {
    const notes = "releaseNotes: Faster meshing\n"
    expect(
      parse(mergeMacFeeds(feed("arm64", "0.2.0", notes), feed("x64", "0.2.0", notes))),
    ).toMatchObject({
      releaseNotes: "Faster meshing",
    })
    expect(() => mergeMacFeeds(feed("arm64", "0.2.0", notes), feed("x64"))).toThrow(/one commit/)
  })

  it("refuses two versions, one arch twice, a merged feed, or an Intel file without x64 in its name", () => {
    expect(() => mergeMacFeeds(feed("arm64", "0.2.0"), feed("x64", "0.2.1"))).toThrow(/one version/)
    expect(() => mergeMacFeeds(feed("x64"), feed("x64"))).toThrow(/one arm64 and one x64/)
    const merged = mergeMacFeeds(feed("arm64"), feed("x64"))
    expect(() => mergeMacFeeds(merged, feed("x64"))).toThrow(/already merged/)
    expect(() => mergeMacFeeds(feed("arm64"), feed("x64").replaceAll("-x64", ""))).toThrow(
      /must say x64/,
    )
  })

  it("refuses a feed without exactly one zip", () => {
    const noZip = feed("x64").replace(
      "Loadpath-0.2.0-x64.zip\n    sha512",
      "Loadpath-0.2.0-x64.pkg\n    sha512",
    )
    expect(() => mergeMacFeeds(feed("arm64"), noZip)).toThrow(/exactly one zip/)
  })
})

describe("collectMacFeed", () => {
  it("keeps each build's feed per arch and merges them once both arches share the folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-feed-"))
    writeFileSync(join(dir, "latest-mac.yml"), feed("arm64"))
    expect(collectMacFeed(dir, "osx-arm64")).toMatch(/arm64 only/)
    expect(readFileSync(join(dir, "latest-mac.yml"), "utf8")).toBe(feed("arm64"))

    writeFileSync(join(dir, "latest-mac.yml"), feed("x64"))
    expect(collectMacFeed(dir, "osx-64")).toMatch(/merged/)
    expect(parse(readFileSync(join(dir, "latest-mac.yml"), "utf8"))).toMatchObject({
      files: { length: 4 },
    })
    expect(existsSync(join(dir, "latest-mac-arm64.yml"))).toBe(true)
    expect(existsSync(join(dir, "latest-mac-x64.yml"))).toBe(true)
  })

  it("does not merge with the other arch's feed of an older version", () => {
    const dir = mkdtempSync(join(tmpdir(), "loadpath-feed-"))
    writeFileSync(join(dir, "latest-mac-arm64.yml"), feed("arm64", "0.1.0"))
    writeFileSync(join(dir, "latest-mac.yml"), feed("x64"))
    expect(collectMacFeed(dir, "osx-64")).toMatch(/x64 only.*is 0\.1\.0/)
    expect(readFileSync(join(dir, "latest-mac.yml"), "utf8")).toBe(feed("x64"))
  })
})
