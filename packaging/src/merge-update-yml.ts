/*
 * One update feed for both Mac arches. Each macOS build writes its own `latest-mac.yml` naming
 * only its arch's zip; a release offers both, so the file uploaded to it must name both:
 *
 *   node packaging/src/merge-update-yml.ts <one latest-mac.yml> <the other> -o <latest-mac.yml>
 *
 * dist.ts does this itself when both arches are built into one folder (collectMacFeed below);
 * the command is for builds made apart (two machines, or two workflow jobs).
 *
 * electron-updater (MacUpdater.filterFilesForArch) tells the arches apart by "arm64" in a file's
 * name: an Apple-silicon Mac, Rosetta included, takes the arm64 files, an Intel Mac the others.
 * The merged file is what electron-builder writes when it builds both arches in one run: zips
 * first, x64 before arm64 within each kind, and the legacy top-level `path` and `sha512` on the
 * x64 zip (an Intel Mac cannot run the arm64 app; an Apple-silicon one can run the x64 app).
 */
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { dump, load } from "js-yaml"
import type { MacPlatform } from "./platform.ts"

/** The feed electron-updater reads on macOS, and each arch's own copy next to it. */
export const MAC_FEED = "latest-mac.yml"
export const archFeed = (p: MacPlatform): string =>
  p === "osx-arm64" ? "latest-mac-arm64.yml" : "latest-mac-x64.yml"

interface FeedFile {
  readonly url: string
  readonly sha512: string
  readonly [key: string]: unknown
}

/** A decoded latest-mac.yml for one arch. */
interface ArchFeed {
  readonly arch: "x64" | "arm64"
  readonly version: string
  readonly releaseDate: string
  readonly files: readonly FeedFile[]
  /** Everything else electron-builder wrote (release notes, minimum macOS): the same for both. */
  readonly rest: Readonly<Record<string, unknown>>
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const decodeFile = (raw: unknown, name: string): FeedFile => {
  if (!isRecord(raw) || typeof raw["url"] !== "string" || typeof raw["sha512"] !== "string")
    throw new Error(`${name}: every entry in files needs a url and a sha512.`)
  return raw as FeedFile
}

/** Parse one arch's feed; refuses a feed that names both arches (already merged) or no zip. */
export const decodeArchFeed = (text: string, name: string): ArchFeed => {
  const raw: unknown = load(text)
  if (!isRecord(raw)) throw new Error(`${name} is not an update feed.`)
  const { version, releaseDate, files, path: _path, sha512: _sha512, ...rest } = raw
  if (typeof version !== "string" || typeof releaseDate !== "string" || !Array.isArray(files))
    throw new Error(`${name} lacks version, releaseDate or files.`)
  const decoded = files.map((f) => decodeFile(f, name))
  const arm = decoded.filter((f) => f.url.includes("arm64"))
  const arch = arm.length === decoded.length ? "arm64" : arm.length === 0 ? "x64" : null
  if (arch === null)
    throw new Error(`${name} names both arm64 and x64 files: it is already merged.`)
  if (arch === "x64" && !decoded.every((f) => f.url.includes("x64")))
    throw new Error(
      `${name}: an Intel file's name must say x64 (mac.artifactName holds \${arch}), or no Mac could tell which build it is.`,
    )
  if (decoded.filter((f) => f.url.endsWith(".zip")).length !== 1)
    throw new Error(`${name} must name exactly one zip: the updater installs from it.`)
  return { arch, version, releaseDate, files: decoded, rest }
}

/** The two arches' feeds (in either order) as one latest-mac.yml. */
export const mergeMacFeeds = (a: string, b: string): string => {
  const feeds = [decodeArchFeed(a, "the first feed"), decodeArchFeed(b, "the second feed")]
  const x64 = feeds.find((f) => f.arch === "x64")
  const arm64 = feeds.find((f) => f.arch === "arm64")
  if (x64 === undefined || arm64 === undefined)
    throw new Error(`Both feeds are ${feeds[0]?.arch ?? ""}: merge one arm64 and one x64 feed.`)
  if (x64.version !== arm64.version)
    throw new Error(
      `The arm64 feed is ${arm64.version} and the x64 feed ${x64.version}: build both from one version.`,
    )
  if (JSON.stringify(x64.rest) !== JSON.stringify(arm64.rest))
    throw new Error(
      "The two feeds differ beyond their files (release notes, minimum macOS): build both from one commit.",
    )
  // A stable sort: zips first, x64 before arm64 within each kind.
  const files = [...x64.files, ...arm64.files].toSorted(
    (p, q) => Number(!p.url.endsWith(".zip")) - Number(!q.url.endsWith(".zip")),
  )
  const zip = files[0] as FeedFile
  // js-yaml, as electron-builder writes the feed and electron-updater reads it: the release
  // date stays a quoted string, never a YAML timestamp.
  return dump(
    {
      version: x64.version,
      files,
      path: zip.url,
      sha512: zip.sha512,
      ...x64.rest,
      releaseDate: x64.releaseDate > arm64.releaseDate ? x64.releaseDate : arm64.releaseDate,
    },
    { lineWidth: 8000, noRefs: true },
  )
}

/**
 * After a macOS build that wrote `latest-mac.yml` into `dir`: keep it as this arch's feed, and
 * make `latest-mac.yml` the merged feed when the other arch's feed for the same version is there
 * too, else this arch's alone. Returns what it did, for the build log.
 */
export const collectMacFeed = (dir: string, p: MacPlatform): string => {
  const feed = join(dir, MAC_FEED)
  const own = join(dir, archFeed(p))
  renameSync(feed, own)
  const other = join(dir, archFeed(p === "osx-arm64" ? "osx-64" : "osx-arm64"))
  const mine = decodeArchFeed(readFileSync(own, "utf8"), own)
  const theirs = existsSync(other) ? decodeArchFeed(readFileSync(other, "utf8"), other) : null
  if (theirs === null || theirs.version !== mine.version) {
    copyFileSync(own, feed)
    return `${MAC_FEED}: ${mine.arch} only (${theirs === null ? "no other arch built here" : `${other} is ${theirs.version}`})`
  }
  writeFileSync(feed, mergeMacFeeds(readFileSync(own, "utf8"), readFileSync(other, "utf8")))
  return `${MAC_FEED}: arm64 and x64 merged`
}

const main = () => {
  const { values, positionals } = parseArgs({
    options: { output: { type: "string", short: "o" } },
    allowPositionals: true,
  })
  const [a, b] = positionals
  if (a === undefined || b === undefined || positionals.length !== 2 || values.output === undefined)
    throw new Error("Usage: merge-update-yml.ts <latest-mac.yml> <latest-mac.yml> -o <out>")
  writeFileSync(values.output, mergeMacFeeds(readFileSync(a, "utf8"), readFileSync(b, "utf8")))
  console.warn(`wrote ${values.output}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
