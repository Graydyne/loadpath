import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { tempDir } from "@loadpath/temp/testing"
import { SHA256SUMS, checksumText, releaseFiles, writeChecksums } from "../src/checksums.ts"
import {
  type PackageReader,
  packageNoticeProblems,
  requiredComponents,
} from "../src/package-notices.ts"
import type { Platform } from "../src/platform.ts"

const component = (id: string, name: string, license: string) => ({
  id,
  name,
  version: "1.0",
  license,
  home: null,
  source: [],
  texts: [`licenses/${id}/LICENSE`],
  recipe: null,
  files: [],
})

/** A package with every licence file `p` needs, as a map of path to text. */
const completePackage = (p: Platform): Map<string, string> => {
  const components = requiredComponents(p).map((r) =>
    component(
      `${r.id}x`,
      r.what,
      /CalculiX|Gmsh|OpenCASCADE|PaStiX|SPM|Scotch/.test(r.what) ? "GPL-2.0-only" : "MIT",
    ),
  )
  const files = new Map<string, string>()
  const electron = p.startsWith("osx") ? "" : "../"
  for (const f of ["LICENSE-MIT", "LICENSE-APACHE", "NOTICE", "Geist-OFL.txt"])
    files.set(`licenses/${f}`, "text")
  files.set(`${electron}LICENSE.electron.txt`, "text")
  files.set(`${electron}LICENSES.chromium.html`, "text")
  files.set("licenses/THIRD-PARTY-LICENSES.txt", components.map((c) => `${c.name} 1.0\n`).join(""))
  const offer = `Written offer: ...\n${components.map((c) => `${c.name} 1.0 (${c.license})\n`).join("")}`
  files.set("licenses/SOURCE-OFFER.txt", offer)
  files.set("tools/licenses/SOURCE-OFFER.txt", offer)
  files.set("tools/licenses/index.json", JSON.stringify({ schema: 1, components }))
  for (const c of components) files.set(`tools/${c.texts[0] ?? ""}`, "licence text")
  return files
}

const reader =
  (files: ReadonlyMap<string, string>): PackageReader =>
  (path) =>
    files.get(path) ?? null

const ids = (p: Platform) => requiredComponents(p).map((c) => c.id)

describe("the licence files in a finished package", () => {
  it("passes a package with every file, on each platform", () => {
    for (const p of ["osx-arm64", "linux-64", "win-64"] as const)
      expect(packageNoticeProblems(p, reader(completePackage(p)))).toEqual([])
  })

  it("names each missing file, component and offer", () => {
    const files = completePackage("osx-arm64")
    files.delete("licenses/SOURCE-OFFER.txt")
    files.delete("LICENSES.chromium.html")
    expect(packageNoticeProblems("osx-arm64", reader(files))).toEqual([
      "licenses/SOURCE-OFFER.txt is missing",
      "LICENSES.chromium.html is missing",
    ])
    const noGmsh = completePackage("linux-64")
    const index = JSON.parse(noGmsh.get("tools/licenses/index.json") ?? "{}") as {
      components: { id: string }[]
    }
    index.components = index.components.filter((c) => !c.id.startsWith("gmsh-"))
    noGmsh.set("tools/licenses/index.json", JSON.stringify(index))
    noGmsh.set("licenses/SOURCE-OFFER.txt", "no offer here")
    expect(packageNoticeProblems("linux-64", reader(noGmsh))).toEqual(
      expect.arrayContaining([
        "licenses/SOURCE-OFFER.txt has no written offer",
        expect.stringMatching(/^no licence for Gmsh/),
      ]),
    )
  })

  it("asks for PaStiX's licences only where the PaStiX ccx ships", () => {
    expect(ids("win-64")).not.toContain("pastix-")
    expect(ids("win-64")).toContain("calculix-")
  })
})

const sha = (text: string) => createHash("sha256").update(text).digest("hex")

describe("SHA256SUMS", () => {
  it("copies this version's DMGs to the fixed names the download button links to, and sums them", async () => {
    const dir = tempDir("loadpath-checksums-")
    writeFileSync(join(dir, "Loadpath-0.9-arm64.dmg"), "old")
    writeFileSync(join(dir, "Loadpath-arm64.dmg"), "old")
    writeFileSync(join(dir, "Loadpath-1.0-arm64.dmg"), "arm")
    writeFileSync(join(dir, "Loadpath-1.0-x64.dmg"), "intel")
    writeFileSync(join(dir, "Loadpath-1.0-arm64.zip"), "zip")
    await writeChecksums(dir, "1.0")
    expect(readFileSync(join(dir, "Loadpath-arm64.dmg"), "utf8")).toBe("arm")
    expect(readFileSync(join(dir, "Loadpath-x64.dmg"), "utf8")).toBe("intel")
    const sums = readFileSync(join(dir, SHA256SUMS), "utf8")
    expect(sums).toContain(`${sha("arm")}  Loadpath-arm64.dmg\n`)
    expect(sums).toContain(`${sha("intel")}  Loadpath-x64.dmg\n`)
    expect(sums).not.toContain("Loadpath-arm64.zip")
  })

  it("lists every release file in sha256sum's format, and leaves out the build logs", async () => {
    const dir = tempDir("loadpath-checksums-")
    writeFileSync(join(dir, "Loadpath-1.0-arm64.dmg"), "dmg")
    writeFileSync(join(dir, "latest-mac.yml"), "feed")
    writeFileSync(join(dir, "builder-debug.yml"), "log")
    mkdirSync(join(dir, "mac-arm64"))
    expect(await writeChecksums(dir, "1.0")).toEqual([
      "Loadpath-1.0-arm64.dmg",
      "Loadpath-arm64.dmg",
      "latest-mac.yml",
    ])
    expect(readFileSync(join(dir, SHA256SUMS), "utf8")).toBe(
      `${sha("dmg")}  Loadpath-1.0-arm64.dmg\n${sha("dmg")}  Loadpath-arm64.dmg\n${sha("feed")}  latest-mac.yml\n`,
    )
    expect(releaseFiles(dir)).not.toContain(SHA256SUMS)
    expect(
      checksumText([
        { file: "b", sha256: "2" },
        { file: "a", sha256: "1" },
      ]),
    ).toBe("1  a\n2  b\n")
  })
})
