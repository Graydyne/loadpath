import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { bundledFiles } from "../src/bundle-inputs.ts"
import { bundledPackages, missingFromNotices, packageDirOf } from "../src/bundled.ts"
import { thirdPartyText } from "../src/notices.ts"
import { type NpmPackage, licenseTexts, permitted } from "../src/npm-licenses.ts"

// THIRD-PARTY-LICENSES.txt once left out docx, which the web app bundles through
// @loadpath/report: the package manager's filtered licence list did not follow workspace packages'
// dependencies. The notices now come from what the bundlers actually take in.

const REPO = join(import.meta.dirname, "..", "..")
const NO_TOOLS = { schema: 1, components: [] } as const

const write = (root: string, files: Record<string, string>) => {
  for (const [rel, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), data)
  }
}
const manifest = (name: string, version: string, extra: object = {}) =>
  JSON.stringify({ name, version, ...extra })

describe("bundled packages from module files, whatever installed them", () => {
  let root = ""
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "loadpath-notices-"))
    write(root, {
      // Bun's isolated linker: the package inside its store entry.
      "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/package.json": manifest(
        "docx",
        "9.16.2",
        { license: "MIT" },
      ),
      "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/dist/index.mjs": "",
      // A nested package.json that only sets the module type is not a package.
      "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/dist/esm/package.json":
        '{"type":"module"}',
      "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/dist/esm/a.js": "",
      // Hoisted (npm, Yarn, Bun's hoisted linker); scoped; the old `licenses` list.
      "bun/node_modules/@scope/pkg/package.json": manifest("@scope/pkg", "1.0.0", {
        licenses: [{ type: "MIT" }, { type: "Apache-2.0" }],
        repository: { url: "https://example.com/pkg" },
      }),
      "bun/node_modules/@scope/pkg/index.js": "",
      "bun/node_modules/docx/package.json": manifest("docx", "9.16.2", { license: "MIT" }),
      "bun/node_modules/docx/dist/index.mjs": "",
      // Our own source.
      "packages/report/package.json": manifest("@loadpath/report", "0.0.0"),
      "packages/report/src/docx.ts": "",
    })
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it("finds the package folder in an isolated store and in a hoisted node_modules", () => {
    expect(
      packageDirOf(
        join(root, "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/dist/esm/a.js"),
      ),
    ).toBe(join(root, "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx"))
    expect(packageDirOf(join(root, "bun/node_modules/@scope/pkg/index.js"))).toBe(
      join(root, "bun/node_modules/@scope/pkg"),
    )
    expect(packageDirOf(join(root, "packages/report/src/docx.ts"))).toBeNull()
  })

  it("lists each package once, with its licence and home", () => {
    const pkgs = bundledPackages([
      join(root, "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/dist/index.mjs"),
      join(root, "isolated/node_modules/.bun/docx@9.16.2/node_modules/docx/dist/esm/a.js"),
      join(root, "bun/node_modules/@scope/pkg/index.js"),
      join(root, "packages/report/src/docx.ts"),
    ])
    expect(pkgs.map((p) => [p.name, p.version, p.license, p.homepage])).toEqual([
      ["@scope/pkg", "1.0.0", "MIT OR Apache-2.0", "https://example.com/pkg"],
      ["docx", "9.16.2", "MIT", null],
    ])
  })

  it("names a package the notices leave out", () => {
    const docx = { name: "docx", version: "9.16.2" }
    expect(missingFromNotices([docx], "docx 9.16.1\n  docx 9.16.2\n")).toEqual(["docx@9.16.2"])
    expect(missingFromNotices([docx], "docx 9.16.2\n  licence: MIT\n")).toEqual([])
  })
})

describe("the shipped notices", () => {
  let files: string[] = []
  let packages: NpmPackage[] = []
  beforeAll(() => {
    files = bundledFiles(REPO)
    packages = bundledPackages(files)
  }, 120_000)

  it("map every bundled node_modules file to a package", () => {
    const unmapped = files.filter((f) => f.includes("node_modules") && packageDirOf(f) === null)
    expect(unmapped).toEqual([])
  })

  it("name every package the web and desktop bundles take code or assets from", () => {
    const npm = packages.map((pkg) => ({ pkg, texts: licenseTexts(pkg.path) }))
    expect(missingFromNotices(packages, thirdPartyText(NO_TOOLS, npm))).toEqual([])
    const names = new Set(packages.map((p) => p.name))
    // One from each source: a workspace package's dependency (the report's docx), the desktop's
    // main (electron-updater), a font asset, and CSS that Tailwind inlines.
    for (const name of ["docx", "electron-updater", "@fontsource-variable/inter", "tailwindcss"])
      expect(names).toContain(name)
  })

  it("ship only permitted licences", () => {
    expect(
      packages.filter((p) => !permitted(p.license)).map((p) => `${p.name} (${p.license})`),
    ).toEqual([])
  })
})
