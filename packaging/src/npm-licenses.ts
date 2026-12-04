/*
 * The npm packages the app ships (bundled into the web app and the desktop main process), their
 * licence texts, and the check that keeps copyleft packages out.
 */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

export interface NpmPackage {
  readonly name: string
  readonly version: string
  /** SPDX expression as the package declares it. */
  readonly license: string
  readonly homepage: string | null
  /** The package's folder, to read its licence file from. */
  readonly path: string
}

/**
 * Licences the app may ship without offering source: permissive code licences, plus the font
 * (OFL-1.1) and data (CC-BY-4.0) licences, which only ask for attribution, given here.
 */
export const PERMITTED: ReadonlySet<string> = new Set([
  "MIT",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "0BSD",
  "CC0-1.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "OFL-1.1",
  "CC-BY-4.0",
])

/** Whether an SPDX expression can be satisfied with permitted licences only. */
export const permitted = (spdx: string): boolean =>
  spdx
    .replace(/[()]/g, " ")
    .split(/\s+OR\s+/i)
    .some((alternative) =>
      alternative.split(/\s+AND\s+/i).every((id) => PERMITTED.has(id.trim().replace(/\+$/, ""))),
    )

/** `pnpm licenses list --json` output: packages grouped by licence. */
export const parsePnpmLicenses = (json: string): NpmPackage[] => {
  const grouped = JSON.parse(json) as Record<
    string,
    {
      name: string
      versions: string[]
      paths: string[]
      license?: string
      homepage?: string
    }[]
  >
  return Object.entries(grouped)
    .flatMap(([license, list]) =>
      list.flatMap((p) =>
        p.versions.map((version, i) => ({
          name: p.name,
          version,
          license: p.license ?? license,
          homepage: p.homepage ?? null,
          path: p.paths[i] ?? p.paths[0] ?? "",
        })),
      ),
    )
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
}

/** The workspace packages whose production dependencies end up in the installer. */
export const SHIPPED_WORKSPACES = ["@loadpath/web", "@loadpath/desktop", "@loadpath/server"]

/** The shipped npm packages, from pnpm's lockfile view of the workspace. */
export const shippedNpmPackages = (repo: string): NpmPackage[] =>
  parsePnpmLicenses(
    execFileSync(
      "pnpm",
      [
        "licenses",
        "list",
        "--json",
        "--prod",
        ...SHIPPED_WORKSPACES.flatMap((w) => ["--filter", w]),
      ],
      { cwd: repo, encoding: "utf8", maxBuffer: 64 << 20, stdio: ["ignore", "pipe", "inherit"] },
    ),
  )

const LICENSE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i

/** The licence (and notice) texts in a package's folder. */
export const licenseTexts = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => LICENSE_FILE.test(f))
        .toSorted()
        .map((f) => readFileSync(join(dir, f), "utf8").trim())
    : []
