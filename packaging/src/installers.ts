import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs"
import { join } from "node:path"
import { load } from "js-yaml"
import { BUILD_LOGS, SHA256SUMS } from "./checksums.ts"

/*
 * The folder a release's installers are built into, one platform after another. It holds one
 * release: a build first clears every other version's files (release.ts), and the checks ask for a
 * file by its whole name, version included, so neither can take the previous release's.
 */

/** Each installer's name, as electron-builder's config in apps/desktop/package.json makes it. */
const NAMES = {
  "dmg-arm64": (v: string) => `Loadpath-${v}-arm64.dmg`,
  "dmg-x64": (v: string) => `Loadpath-${v}-x64.dmg`,
  "zip-arm64": (v: string) => `Loadpath-${v}-arm64.zip`,
  "zip-x64": (v: string) => `Loadpath-${v}-x64.zip`,
  appimage: (v: string) => `Loadpath-${v}-x86_64.AppImage`,
  deb: (v: string) => `loadpath_${v}_amd64.deb`,
  nsis: (v: string) => `Loadpath-Setup-${v}-x64.exe`,
  portable: (v: string) => `Loadpath-${v}-x64-portable.exe`,
} as const

export type Installer = keyof typeof NAMES
export const INSTALLERS = Object.keys(NAMES) as readonly Installer[]

export const installerName = (version: string, kind: Installer): string => NAMES[kind](version)

/** The path of this version's installer in `dir`, or null when it was not built. */
export const builtInstaller = (dir: string, version: string, kind: Installer): string | null => {
  const file = join(dir, installerName(version, kind))
  return existsSync(file) ? file : null
}

/** The version an update feed offers; null for one that cannot be read. */
const feedVersion = (file: string): string | null => {
  try {
    const feed: unknown = load(readFileSync(file, "utf8"))
    return typeof feed === "object" && feed !== null && "version" in feed
      ? String(feed.version)
      : null
  } catch {
    return null
  }
}

/** A file a release build writes: an installer, its blockmap, a feed, the sums or a build log. */
const isReleaseFile = (name: string): boolean =>
  /^(Loadpath-|loadpath_).*\.(dmg|zip|exe|deb|AppImage)(\.blockmap)?$/.test(name) ||
  /^latest.*\.yml$/.test(name) ||
  name === SHA256SUMS ||
  BUILD_LOGS.has(name)

/**
 * Delete what other releases left in `dir`, and the files that carry no version (the fixed-name
 * DMGs, SHA256SUMS), which every release writes again; the names deleted. Files no build wrote stay.
 */
export const clearOtherReleases = (dir: string, version: string): readonly string[] => {
  if (!existsSync(dir)) return []
  const ours = new Set(
    INSTALLERS.flatMap((kind) => {
      const name = installerName(version, kind)
      return [name, `${name}.blockmap`]
    }),
  )
  const gone = readdirSync(dir).filter((name) => {
    const file = join(dir, name)
    if (!isReleaseFile(name) || !statSync(file).isFile() || ours.has(name)) return false
    return !name.startsWith("latest") || feedVersion(file) !== version
  })
  for (const name of gone) rmSync(join(dir, name))
  return gone
}
