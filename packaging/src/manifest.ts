import { createHash } from "node:crypto"
import { readFileSync, readdirSync, lstatSync } from "node:fs"
import { join, posix } from "node:path"
import type { Platform } from "./platform.ts"

export interface ManifestFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

/** tools/manifest.json: what the bundle holds and where it came from. */
export interface Manifest {
  readonly schema: 1
  readonly platform: Platform
  /** Prefix-relative paths of the tools, the same keys as @loadpath/server's ToolPaths. */
  readonly tools: {
    readonly ccx: string
    readonly python: string
    readonly gmsh: string
    readonly gmshHelpers: string
  }
  readonly versions: { readonly ccx: string; readonly gmsh: string; readonly python: string }
  readonly source: {
    /** packaging/env/locks/<platform>.txt and its sha256. */
    readonly lock: string
    readonly lockSha256: string
    /** "conda" (from the lock) or the path of the ccx that was bundled instead. */
    readonly ccx: string
  }
  /** Libraries the bundle expects from the operating system. */
  readonly systemLibraries: readonly string[]
  readonly sizes: {
    /** The locked conda env as installed. */
    readonly envBytes: number
    /** That env trimmed the way FreeCAD-Bundle does (no headers, static libs, extra bin/). */
    readonly freecadStyleBytes: number
    /** This bundle, manifest excluded. */
    readonly bundleBytes: number
  }
  readonly files: readonly ManifestFile[]
}

export const MANIFEST = "manifest.json"

export const sha256 = (data: Buffer | string): string =>
  createHash("sha256").update(data).digest("hex")

/** Every regular file under `root`, as sorted POSIX paths relative to it. */
export const listFiles = (root: string, dir = ""): string[] =>
  readdirSync(join(root, dir))
    .toSorted()
    .flatMap((name) => {
      const rel = dir === "" ? name : posix.join(dir, name)
      const stat = lstatSync(join(root, rel))
      if (stat.isDirectory()) return listFiles(root, rel)
      return stat.isFile() ? [rel] : []
    })

export const describeFiles = (root: string): ManifestFile[] =>
  listFiles(root)
    .filter((rel) => rel !== MANIFEST)
    .map((rel) => {
      const data = readFileSync(join(root, rel))
      return { path: rel, size: data.length, sha256: sha256(data) }
    })

/** Differences between the manifest and the files on disk; empty when the bundle is intact. */
export const checkFiles = (root: string, manifest: Manifest): string[] => {
  const problems: string[] = []
  const onDisk = new Map(describeFiles(root).map((f) => [f.path, f]))
  for (const f of manifest.files) {
    const actual = onDisk.get(f.path)
    if (actual === undefined) problems.push(`missing ${f.path}`)
    else if (actual.sha256 !== f.sha256) problems.push(`changed ${f.path}`)
    onDisk.delete(f.path)
  }
  for (const extra of onDisk.keys()) problems.push(`unlisted ${extra}`)
  return problems
}
