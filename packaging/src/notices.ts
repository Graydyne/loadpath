/*
 * The licence folder an installer ships next to the app (`<resources>/licenses`), the same way
 * for every platform:
 *
 *   node packaging/src/notices.ts [--platform win-64]
 *
 * Run after build.ts. It writes packaging/build/<os>-<arch>/licenses/ with Loadpath's own
 * licences and NOTICE, THIRD-PARTY-LICENSES.txt (the native tools from the bundle's
 * tools/licenses/index.json, then every npm package the web and desktop bundles take code or
 * assets from, with its licence text) and the source offer. It fails when a shipped npm package
 * has a licence outside `PERMITTED`, or when the text leaves one out.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { BUILD_DIR, bundleDir } from "./build.ts"
import { LICENSES_DIR, LICENSE_INDEX, type LicenseIndex, SOURCE_OFFER } from "./licenses.ts"
import { bundledFiles } from "./bundle-inputs.ts"
import { bundledPackages, missingFromNotices } from "./bundled.ts"
import { type NpmPackage, licenseTexts, permitted } from "./npm-licenses.ts"
import { type Platform, builderTarget, hostPlatform, parsePlatform } from "./platform.ts"

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

export const THIRD_PARTY = "THIRD-PARTY-LICENSES.txt"
/** Loadpath's own licence files, shipped as they are. */
const OWN = ["NOTICE", "LICENSE-MIT", "LICENSE-APACHE"]

const rule = "=".repeat(78)

/** THIRD-PARTY-LICENSES.txt from the tools' licence index and the shipped npm packages. */
export const thirdPartyText = (
  index: LicenseIndex,
  npm: readonly { readonly pkg: NpmPackage; readonly texts: readonly string[] }[],
): string => {
  const lines = [
    "Third-party software in Loadpath",
    "",
    "Loadpath is licensed under MIT OR Apache-2.0 (LICENSE-MIT and LICENSE-APACHE here).",
    "It ships the software below under the licences named. Source for the copyleft",
    `components, and a written offer, is in ${SOURCE_OFFER}.`,
    "",
    rule,
    "Native tools (resources/tools), run as separate programs",
    rule,
    "",
    "Licence texts and build recipes are in tools/licenses/<component>/.",
    "",
  ]
  for (const c of index.components) {
    lines.push(`${c.name} ${c.version}`, `  licence: ${c.license}`)
    if (c.note !== undefined) lines.push(`  note: ${c.note}`)
    if (c.home !== null) lines.push(`  home: ${c.home}`)
    lines.push(`  texts: ${c.texts.map((t) => `tools/${t}`).join(", ")}`, "")
  }
  lines.push(rule, "npm packages in the application", rule, "")
  for (const { pkg, texts } of npm) {
    lines.push(`${pkg.name} ${pkg.version}`, `  licence: ${pkg.license}`)
    if (pkg.homepage !== null) lines.push(`  home: ${pkg.homepage}`)
    lines.push("")
    if (texts.length === 0)
      lines.push(`  (the package ships no licence file; it declares ${pkg.license})`, "")
    for (const t of texts) lines.push(t, "")
    lines.push("-".repeat(78), "")
  }
  return `${lines.join("\n")}\n`
}

const main = () => {
  const { values } = parseArgs({ options: { platform: { type: "string" } } })
  const p: Platform | null =
    values.platform === undefined ? hostPlatform() : parsePlatform(values.platform)
  if (p === null) throw new Error("Pass --platform osx-arm64, osx-64, linux-64 or win-64.")
  const tools = bundleDir(p)
  const indexPath = join(tools, LICENSE_INDEX)
  if (!existsSync(indexPath))
    throw new Error(`${indexPath} is missing: run node packaging/src/build.ts --platform ${p}.`)
  const index = JSON.parse(readFileSync(indexPath, "utf8")) as LicenseIndex

  const packages = bundledPackages(bundledFiles(REPO))
  const refused = packages.filter((pkg) => !permitted(pkg.license))
  if (refused.length > 0) {
    throw new Error(
      `These npm packages ship in the app under licences that need a source offer or are unknown:\n  ${refused
        .map((pkg) => `${pkg.name}@${pkg.version} (${pkg.license})`)
        .join(
          "\n  ",
        )}\nReplace them, or add the licence to PERMITTED in npm-licenses.ts with a reason.`,
    )
  }

  const out = join(BUILD_DIR, builderTarget(p), LICENSES_DIR)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  for (const name of OWN) copyFileSync(join(REPO, name), join(out, name))
  copyFileSync(join(tools, LICENSES_DIR, SOURCE_OFFER), join(out, SOURCE_OFFER))
  const npm = packages.map((pkg) => ({ pkg, texts: licenseTexts(pkg.path) }))
  const text = thirdPartyText(index, npm)
  const missing = missingFromNotices(packages, text)
  if (missing.length > 0) throw new Error(`${THIRD_PARTY} leaves out ${missing.join(", ")}.`)
  writeFileSync(join(out, THIRD_PARTY), text)
  console.warn(
    `notices: ${out}: ${index.components.length} tool components, ${packages.length} npm packages`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
