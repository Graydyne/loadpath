/*
 * The licence files every installer must carry, checked in the finished package: the DMG and zip
 * on macOS, the AppImage and .deb on Linux, the installed and portable app on Windows. The
 * afterPack hook runs it on the app folder before electron-builder packs it, and release.ts
 * --verify on each package after, so a package that lost a file in packing fails too.
 *
 * What the licences ask, as we read them (packaging/PLATFORMS.md "Licences in each package"):
 * the GPL and LGPL want their full text and the source, or a written offer for it, with the
 * binaries; the BSD, MIT, Apache and OFL licences want their text and notices; the CeCILL ones
 * follow the GPL's rules.
 */
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { CALCULIX_LICENSE, LICENSE_INDEX, type LicenseIndex, SOURCE_OFFER } from "./licenses.ts"
import { type Platform, isMac } from "./platform.ts"
import { CCX_BUILDS } from "./solvers.ts"

/** Reads a file of the package by its path from the app's resources folder; null when absent. */
export type PackageReader = (fromResources: string) => string | null

/** Loadpath's own licences, the third-party notices and the source offer: `<resources>/licenses`. */
const NOTICES = [
  "licenses/LICENSE-MIT",
  "licenses/LICENSE-APACHE",
  "licenses/NOTICE",
  "licenses/THIRD-PARTY-LICENSES.txt",
  `licenses/${SOURCE_OFFER}`,
  "licenses/Geist-OFL.txt",
] as const

/** Electron's and Chromium's notices: in Resources on macOS, beside `resources` elsewhere. */
const electronNotices = (p: Platform): readonly string[] =>
  ["LICENSE.electron.txt", "LICENSES.chromium.html"].map((f) => (isMac(p) ? f : `../${f}`))

/** A bundled native component that must be named, with its licence texts, in every package. */
interface RequiredComponent {
  /** The start of its id in tools/licenses/index.json ("calculix-2.24" or "calculix-2.24-pastix"). */
  readonly id: string
  readonly what: string
}

/** The native components the licence folder must cover on `p`. */
export const requiredComponents = (p: Platform): readonly RequiredComponent[] => [
  { id: "calculix-", what: `CalculiX (${CALCULIX_LICENSE.license})` },
  { id: "gmsh-", what: "Gmsh (GPL-2.0-or-later with its linking exception)" },
  { id: "python-gmsh-", what: "Gmsh's Python API" },
  { id: "occt-", what: "OpenCASCADE (LGPL-2.1)" },
  { id: "libopenblas-", what: "OpenBLAS (BSD-3-Clause)" },
  { id: "spooles-", what: "SPOOLES (public domain)" },
  { id: "python-3", what: "Python (PSF)" },
  ...(CCX_BUILDS[p].kind === "pastix"
    ? [
        { id: "pastix-", what: "PaStiX (LGPL-3.0-or-later)" },
        { id: "spm-", what: "SPM (CeCILL-2.0)" },
        { id: "libscotch-", what: "Scotch (CeCILL-C)" },
      ]
    : []),
]

const parseIndex = (text: string): LicenseIndex | null => {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === "object" && parsed !== null && "components" in parsed
      ? (parsed as LicenseIndex)
      : null
  } catch {
    return null
  }
}

/** Each licence file `p`'s package lacks, in words; empty when it has them all. */
export const packageNoticeProblems = (p: Platform, read: PackageReader): string[] => {
  const problems = [...NOTICES, ...electronNotices(p)]
    .filter((f) => read(f) === null)
    .map((f) => `${f} is missing`)
  const indexText = read(`tools/${LICENSE_INDEX}`)
  const index = indexText === null ? null : parseIndex(indexText)
  if (index === null) return [...problems, `tools/${LICENSE_INDEX} is missing or unreadable`]
  const offer = read(`licenses/${SOURCE_OFFER}`) ?? ""
  if (offer !== "" && !/Written offer/.test(offer))
    problems.push(`licenses/${SOURCE_OFFER} has no written offer`)
  if (read(`tools/licenses/${SOURCE_OFFER}`) === null)
    problems.push(`tools/licenses/${SOURCE_OFFER} is missing`)
  const thirdParty = read("licenses/THIRD-PARTY-LICENSES.txt") ?? ""
  for (const need of requiredComponents(p)) {
    const c = index.components.find((x) => x.id.startsWith(need.id))
    if (c === undefined) {
      problems.push(`no licence for ${need.what} in tools/${LICENSE_INDEX}`)
      continue
    }
    if (c.texts.length === 0) problems.push(`${need.what} has no licence text`)
    for (const t of c.texts) if (read(`tools/${t}`) === null) problems.push(`tools/${t} is missing`)
    if (thirdParty !== "" && !thirdParty.includes(`${c.name} ${c.version}\n`))
      problems.push(`THIRD-PARTY-LICENSES.txt does not name ${need.what}`)
    const copyleft = /GPL|CECILL/i.test(c.license)
    if (copyleft && offer !== "" && !offer.includes(`${c.name} ${c.version} (`))
      problems.push(`${SOURCE_OFFER} does not offer the source of ${need.what}`)
  }
  return problems
}

/** A reader over an app's resources folder on disk. */
export const dirReader =
  (resources: string): PackageReader =>
  (fromResources) => {
    const file = join(resources, fromResources)
    return existsSync(file) && statSync(file).isFile() ? readFileSync(file, "utf8") : null
  }

/** One line for a release report: every licence file there, or the ones that are not. */
export const noticesDetail = (problems: readonly string[]): string =>
  problems.length === 0
    ? "every licence file and source offer is there"
    : problems.slice(0, 8).join("; ")
