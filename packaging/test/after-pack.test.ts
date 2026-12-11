import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { afterEach, describe, expect, it } from "vitest"
// @ts-expect-error: electron-builder loads the hook as plain JavaScript; it has no types.
import afterPack from "../electron/after-pack.mjs"
import { BUNDLED_SAMPLES } from "../src/app-resources.ts"
import { type LicenseIndex, sourceOffer } from "../src/licenses.ts"
import { sha256 } from "../src/manifest.ts"
import { thirdPartyText } from "../src/notices.ts"
import { machO } from "./fixtures.ts"

// The hook is the one gate between electron-builder's output and an installer:
// extraResources copies nothing, silently, when a source folder is missing.
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A packed macOS arm64 app folder holding `files` under Contents/Resources. */
const packedMac = (files: readonly string[]) => {
  const out = tempDir("loadpath-after-pack-")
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
    packager: {
      appInfo: { productFilename: "Loadpath", version: "0.1.1" },
      info: { metadata: {} },
    },
  }
}

const NOTICES = [
  "licenses/THIRD-PARTY-LICENSES.txt",
  "licenses/SOURCE-OFFER.txt",
  "licenses/NOTICE",
] as const

/** The `loadpath` command's bundle and playbook, which apps/desktop's build puts in out/cli. */
const CLI = ["cli/lib/loadpath.mjs", "cli/skill/loadpath-fea.md"] as const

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
      ...packedMac(["web/index.html", "tools/manifest.json", ...NOTICES, ...CLI, ...samples]),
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

const LGPL3 = "GNU LESSER GENERAL PUBLIC LICENSE\n  Version 3, 29 June 2007\n"
const GPL3 = "GNU GENERAL PUBLIC LICENSE\n  Version 3, 29 June 2007\n"
const GPL2 = "GNU GENERAL PUBLIC LICENSE\n  Version 2, June 1991\n"
const CECILL2 = "CeCILL FREE SOFTWARE LICENSE AGREEMENT\n...\nVersion 2.0 dated 2006-09-05.\n"

/** An index entry covering `files` under `license`. */
const component = (
  id: string,
  license: string,
  texts: string[],
  files: string[],
  name: string = id,
) => ({
  id,
  name,
  version: "1",
  license,
  home: null,
  source: [`${id} source`],
  texts,
  recipe: null,
  files,
})

/**
 * A complete packed macOS arm64 app with a PaStiX ccx: the tools (ccx with its PaStiX and SPM
 * parts, a shared library), their licences, the notices and the samples. `change` edits the
 * tools' files and components, then the notices, before they are written.
 */
const packedPastixApp = (change: (files: Map<string, string>) => void = () => {}) => {
  const tools = new Map<string, string>([
    ["bin/ccx", "ccx"],
    ["bin/python", "python"],
    ["bin/gmsh", "gmsh"],
    ["lib/libscotch.dylib", "scotch"],
    ["licenses/calculix/gpl-2.0.txt", GPL2],
    ["licenses/pastix/LICENSE.txt", LGPL3],
    ["licenses/pastix/GPL-3.0-only.txt", GPL3],
    ["licenses/spm/LICENSE.txt", CECILL2],
    ["licenses/scotch/LICENSE", "CeCILL-C FREE SOFTWARE LICENSE AGREEMENT"],
    ["licenses/tools/LICENSE", "BSD"],
    ["licenses/gmsh/LICENSE", GPL2],
    ["licenses/occt/LICENSE", "GNU LESSER GENERAL PUBLIC LICENSE\n  Version 2.1, February 1999\n"],
    ["licenses/python/LICENSE", "PSF"],
    ["licenses/spooles/LICENSE", "public domain"],
    ["licenses/SOURCE-OFFER.txt", "offer"],
  ])
  const index: LicenseIndex = {
    schema: 1,
    components: [
      component(
        "calculix-2.24-pastix",
        "GPL-2.0-only",
        ["licenses/calculix/gpl-2.0.txt"],
        ["bin/ccx"],
        "calculix",
      ),
      component(
        "pastix-6.4.0",
        "LGPL-3.0-or-later",
        ["licenses/pastix/LICENSE.txt", "licenses/pastix/GPL-3.0-only.txt"],
        ["bin/ccx"],
        "pastix",
      ),
      component("spm-6.4.0", "CECILL-2.0", ["licenses/spm/LICENSE.txt"], ["bin/ccx"], "spm"),
      component(
        "libscotch-7.0",
        "CECILL-C",
        ["licenses/scotch/LICENSE"],
        ["lib/libscotch.dylib"],
        "scotch",
      ),
      component(
        "spooles-2.2",
        "Public Domain",
        ["licenses/spooles/LICENSE"],
        ["bin/ccx"],
        "spooles",
      ),
      component(
        "libopenblas-0.3",
        "BSD-3-Clause",
        ["licenses/tools/LICENSE"],
        ["bin/ccx"],
        "openblas",
      ),
      component("gmsh-4.15", "GPL-2.0-or-later", ["licenses/gmsh/LICENSE"], ["bin/gmsh"], "gmsh"),
      component(
        "python-gmsh-4.15",
        "GPL-2.0-or-later",
        ["licenses/gmsh/LICENSE"],
        ["bin/python"],
        "python-gmsh",
      ),
      component("occt-8.0", "LGPL-2.1-only", ["licenses/occt/LICENSE"], ["bin/gmsh"], "occt"),
      component("python-3.12", "Python-2.0", ["licenses/python/LICENSE"], ["bin/python"], "python"),
    ],
  }
  change(tools)
  tools.set("licenses/index.json", JSON.stringify(index))
  const notices = new Map<string, string>([
    ["licenses/THIRD-PARTY-LICENSES.txt", thirdPartyText(index, [])],
    ["licenses/SOURCE-OFFER.txt", sourceOffer(index)],
    ["licenses/NOTICE", "Loadpath"],
    ["licenses/LICENSE-MIT", "MIT"],
    ["licenses/LICENSE-APACHE", "Apache"],
    ["licenses/Geist-OFL.txt", "OFL"],
    ["LICENSE.electron.txt", "Electron"],
    ["LICENSES.chromium.html", "Chromium"],
  ])
  change(notices)
  const manifest = {
    schema: 1,
    platform: "osx-arm64",
    tools: { ccx: "bin/ccx", python: "bin/python", gmsh: "bin/gmsh", gmshHelpers: "mesher-gmsh" },
    linearSolvers: ["pastix", "spooles", "iterative-scaling"],
    files: [...tools.keys()].toSorted().map((path) => {
      const text = tools.get(path) ?? ""
      return { path, size: text.length, sha256: sha256(text) }
    }),
  }
  const context = packedMac([
    "web/index.html",
    ...CLI,
    ...BUNDLED_SAMPLES.map((f) => `samples/${f}`),
  ])
  const resources = join(context.appOutDir, "Loadpath.app", "Contents", "Resources")
  const write = (rel: string, text: string) => {
    mkdirSync(dirname(join(resources, rel)), { recursive: true })
    writeFileSync(join(resources, rel), text)
  }
  for (const [rel, text] of tools) write(`tools/${rel}`, text)
  for (const [rel, text] of notices) write(rel, text)
  write("tools/manifest.json", JSON.stringify(manifest))
  for (const tool of ["bin/ccx", "bin/python", "bin/gmsh"])
    chmodSync(join(resources, "tools", tool), 0o755)
  return context
}

describe("afterPack, on the licences of a PaStiX ccx", () => {
  it("passes an app whose every shipped library has its licence text and notice", async () => {
    await expect(afterPack(packedPastixApp())).resolves.toBeUndefined()
  })

  // Written before electron-builder signs the app, under Contents/Resources, so the signature
  // seals it (cli-launcher.ts).
  it("writes the loadpath command's launcher into the app, executable, before signing", async () => {
    const context = packedPastixApp()
    await afterPack(context)
    const launcher = join(
      context.appOutDir,
      "Loadpath.app",
      "Contents",
      "Resources",
      "cli",
      "loadpath",
    )
    expect(statSync(launcher).mode & 0o777).toBe(0o755)
    expect(readFileSync(launcher, "utf8")).toContain(`'../MacOS/Loadpath'`)
  })

  it("refuses an app packaged without the loadpath command's bundle", async () => {
    const context = packedMac(["web/index.html", "tools/manifest.json", ...NOTICES])
    await expect(afterPack(context)).rejects.toThrow(
      /missing cli\/lib\/loadpath\.mjs.*bun run --cwd apps\/desktop build/,
    )
  })

  // Runs, kept results and reports stamp the desktop package's version (apps/server/src/version.ts).
  it("refuses an app versioned 0.0.0, which would stamp every run with it", async () => {
    const context = packedPastixApp()
    context.packager.appInfo.version = "0.0.0"
    await expect(afterPack(context)).rejects.toThrow(
      /version 0\.0\.0.*apps\/desktop\/package\.json/,
    )
  })

  it("refuses an app whose statically linked SPM ships without the CeCILL 2.0 text", async () => {
    const context = packedPastixApp((files) => {
      if (files.has("licenses/spm/LICENSE.txt")) files.set("licenses/spm/LICENSE.txt", "SPM")
    })
    await expect(afterPack(context)).rejects.toThrow(
      "spm-6.4.0 (CECILL-2.0) ships no text of the CeCILL 2.0 licence",
    )
  })

  it("refuses an app whose notices leave out a shipped library", async () => {
    const context = packedPastixApp((files) => {
      const text = files.get("licenses/THIRD-PARTY-LICENSES.txt")
      if (text !== undefined)
        files.set("licenses/THIRD-PARTY-LICENSES.txt", text.replace("scotch 1\n", ""))
    })
    await expect(afterPack(context)).rejects.toThrow(
      "THIRD-PARTY-LICENSES.txt does not name scotch 1",
    )
  })

  it("refuses an app whose source offer leaves out a copyleft part of ccx", async () => {
    const context = packedPastixApp((files) => {
      const text = files.get("licenses/SOURCE-OFFER.txt")
      if (text !== undefined)
        files.set("licenses/SOURCE-OFFER.txt", text.replace("pastix 1 (LGPL-3.0-or-later)\n", ""))
    })
    await expect(afterPack(context)).rejects.toThrow("SOURCE-OFFER.txt does not offer pastix 1")
  })
})
