/*
 * From the files the bundles take in (bundle-inputs.ts) to the npm packages they come from, and
 * the check that the notices name each one. Only the file system is read: a package is the
 * folder right inside a node_modules (or a @scope in one) with a package.json, which is how
 * npm, Yarn and Bun (isolated or hoisted) all lay packages out, so changing the package manager changes nothing
 * here.
 */
import { existsSync, readFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import type { NpmPackage } from "./npm-licenses.ts"

/** The package folder a file belongs to; null for a file outside node_modules (our own code). */
export const packageDirOf = (file: string): string | null => {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const parent = dirname(dir)
    const inModules =
      basename(parent) === "node_modules" ||
      (basename(parent).startsWith("@") && basename(dirname(parent)) === "node_modules")
    if (inModules && !basename(dir).startsWith(".") && existsSync(join(dir, "package.json")))
      return dir
  }
  return null
}

type Manifest = {
  readonly name?: unknown
  readonly version?: unknown
  readonly license?: unknown
  readonly licenses?: unknown
  readonly homepage?: unknown
  readonly repository?: unknown
}

const typeOf = (v: unknown): string | null =>
  typeof v === "string"
    ? v
    : typeof v === "object" && v !== null && "type" in v && typeof v.type === "string"
      ? v.type
      : null

/** The SPDX expression a manifest declares: `license`, or the old `licenses` list; else UNKNOWN. */
const licenseOf = (m: Manifest): string => {
  const one = typeOf(m.license)
  if (one !== null) return one
  const list = Array.isArray(m.licenses) ? m.licenses.map(typeOf).filter((t) => t !== null) : []
  return list.length > 0 ? list.join(" OR ") : "UNKNOWN"
}

const homepageOf = (m: Manifest): string | null => {
  if (typeof m.homepage === "string") return m.homepage
  const repo = m.repository
  if (typeof repo === "string") return repo
  return typeof repo === "object" && repo !== null && "url" in repo && typeof repo.url === "string"
    ? repo.url
    : null
}

/** The package in `dir`, from its package.json. */
export const packageAt = (dir: string): NpmPackage => {
  const file = join(dir, "package.json")
  const m = JSON.parse(readFileSync(file, "utf8")) as Manifest
  if (typeof m.name !== "string" || typeof m.version !== "string")
    throw new Error(`${file} has no name or version.`)
  return {
    name: m.name,
    version: m.version,
    license: licenseOf(m),
    homepage: homepageOf(m),
    path: dir,
  }
}

/** Each npm package the files come from, once per name and version, sorted. */
export const bundledPackages = (files: Iterable<string>): NpmPackage[] => {
  const byKey = new Map<string, NpmPackage>()
  const dirs = new Set<string>()
  for (const f of files) {
    const dir = packageDirOf(f)
    if (dir !== null) dirs.add(dir)
  }
  for (const dir of dirs) {
    const pkg = packageAt(dir)
    byKey.set(`${pkg.name}@${pkg.version}`, pkg)
  }
  return [...byKey.values()].toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  )
}

/** The packages a notices text leaves out: each must have its own "<name> <version>" line. */
export const missingFromNotices = (
  packages: readonly Pick<NpmPackage, "name" | "version">[],
  notices: string,
): string[] => {
  const lines = new Set(notices.split("\n"))
  return packages
    .filter((p) => !lines.has(`${p.name} ${p.version}`))
    .map((p) => `${p.name}@${p.version}`)
}
