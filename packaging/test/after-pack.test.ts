import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
// @ts-expect-error: electron-builder loads the hook as plain JavaScript; it has no types.
import afterPack from "../electron/after-pack.mjs"
import { BUNDLED_SAMPLES } from "../src/app-resources.ts"
import { machO } from "./fixtures.ts"

// The hook is the one gate between electron-builder's output and an installer:
// extraResources copies nothing, silently, when a source folder is missing.
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A packed macOS arm64 app folder holding `files` under Contents/Resources. */
const packedMac = (files: readonly string[]) => {
  const out = mkdtempSync(join(tmpdir(), "loadpath-after-pack-"))
  dirs.push(out)
  const resources = join(out, "Loadpath.app", "Contents", "Resources")
  mkdirSync(resources, { recursive: true })
  for (const f of files) {
    mkdirSync(dirname(join(resources, f)), { recursive: true })
    writeFileSync(join(resources, f), "")
  }
  return {
    electronPlatformName: "darwin",
    arch: 3,
    appOutDir: out,
    packager: { appInfo: { productFilename: "Loadpath" }, info: { metadata: {} } },
  }
}

const NOTICES = [
  "licenses/THIRD-PARTY-LICENSES.txt",
  "licenses/SOURCE-OFFER.txt",
  "licenses/NOTICE",
] as const

describe("afterPack", () => {
  it("refuses an app packaged without the web build", async () => {
    const context = packedMac(["tools/manifest.json", ...NOTICES])
    await expect(afterPack(context)).rejects.toThrow(
      /missing web\/index\.html.*bun run --cwd apps\/web build/,
    )
  })

  it("refuses an app packaged without a sample", async () => {
    const all = ["web/index.html", "tools/manifest.json", ...NOTICES]
    const samples = BUNDLED_SAMPLES.map((f) => `samples/${f}`)
    const context = packedMac([...all, ...samples.slice(1)])
    await expect(afterPack(context)).rejects.toThrow(`missing ${samples[0]}`)
  })

  it("names every missing resource at once", async () => {
    const context = packedMac([])
    const error: Error = await afterPack(context).then(
      () => new Error("afterPack passed"),
      (e: Error) => e,
    )
    for (const path of ["web/index.html", "tools/manifest.json", ...NOTICES])
      expect(error.message).toContain(path)
  })

  it("refuses an Intel app holding Apple-silicon code, before it is signed", async () => {
    const samples = BUNDLED_SAMPLES.map((f) => `samples/${f}`)
    const context = {
      ...packedMac(["web/index.html", "tools/manifest.json", ...NOTICES, ...samples]),
      arch: 1,
    }
    const frameworks = join(context.appOutDir, "Loadpath.app", "Contents", "Frameworks")
    mkdirSync(frameworks, { recursive: true })
    writeFileSync(join(frameworks, "Helper"), machO({ cpu: "arm64", executable: true }))
    await expect(afterPack(context)).rejects.toThrow(
      /Contents\/Frameworks\/Helper: arm64 \(osx-64 needs x86_64 only\)/,
    )
  })
})
