/*
 * Copy the tools and their closure out of a conda prefix into a fresh bundle folder.
 */
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs"
import { dirname, join, posix, relative, sep } from "node:path"
import { type Binary, readBinary } from "./binary.ts"
import { MINGW_BIN, type PrefixView, closure } from "./closure.ts"
import { type ToolLayout, isNativeModule, keepPythonFile } from "./layout.ts"
import { listFiles, sha256 } from "./manifest.ts"
import type { BinaryFormat } from "./platform.ts"

/** A view of a prefix on disk, caching parsed binaries. */
export const prefixView = (root: string, format: BinaryFormat): PrefixView => {
  const binaries = new Map<string, Binary | null>()
  // Windows resolves DLL names case-insensitively.
  let lowerIndex: Map<string, string> | null = null
  const find = (rel: string): string | null => {
    const normal = posix.normalize(rel)
    if (format !== "pe") return existsSync(join(root, normal)) ? normal : null
    lowerIndex ??= new Map(listFiles(root).map((f) => [f.toLowerCase(), f]))
    return lowerIndex.get(normal.toLowerCase()) ?? null
  }
  const realRoot = realpathSync(root)
  const real = (rel: string): string => {
    const target = relative(realRoot, realpathSync(join(root, rel)))
      .split(sep)
      .join("/")
    return target.startsWith("..") ? rel : target
  }
  const inspect = (rel: string): Binary | null => {
    if (!binaries.has(rel)) {
      const path = join(root, rel)
      binaries.set(rel, statSync(path).isFile() ? readBinary(readFileSync(path)) : null)
    }
    return binaries.get(rel) ?? null
  }
  return { root, find, real, inspect }
}

export interface Source {
  /** Absolute path of the conda prefix. */
  readonly prefix: string
  /** Prefix-relative files to bundle along with their native closure. */
  readonly entries: readonly string[]
  /** Prefix-relative files to bundle as they are (Python sources and native modules). */
  readonly data: readonly string[]
  /** Python sources bundled under another path: bundle-relative path to prefix-relative one. */
  readonly renamed?: ReadonlyMap<string, string>
}

/** The Python files to bundle from a prefix: the kept stdlib, numpy and gmsh.py. */
export const pythonFiles = (prefix: string, layout: ToolLayout): string[] => {
  const dirs = [...new Set([layout.pythonLib, layout.pythonDynload])]
  return dirs
    .filter((dir) => existsSync(join(prefix, dir)))
    .flatMap((dir) => listFiles(join(prefix, dir)).map((f) => posix.join(dir, f)))
    .filter((rel) => keepPythonFile(layout, rel))
}

/**
 * `noarch: python` files that a cross-platform install left at the Unix site-packages path
 * (`layout.crossSitePackages`), keyed by where the target's Python looks for them.
 */
export const crossInstalledPython = (prefix: string, layout: ToolLayout): Map<string, string> => {
  const from = layout.crossSitePackages
  if (from === null || !existsSync(join(prefix, from))) return new Map()
  return new Map(
    listFiles(join(prefix, from))
      .map((f) => [posix.join(layout.sitePackages, f), posix.join(from, f)] as const)
      .filter(([to]) => keepPythonFile(layout, to)),
  )
}

/** Windows loads a DLL's dependencies from the executable's folder, not from MinGW's. */
const bundleFolder = (dir: string): string => (dir === MINGW_BIN ? "Library/bin" : dir)

export interface Staged {
  /** Bundle-relative path (the same as prefix-relative) to the absolute source file. */
  readonly files: ReadonlyMap<string, string>
  /**
   * Library file names to load by another name: a file loaded under several names (libblas,
   * libcblas and liblapack are one OpenBLAS) is bundled once, and its loaders are rewritten to
   * the one name, instead of shipping three copies or relying on symlinks surviving packaging.
   */
  readonly aliases: ReadonlyMap<string, string>
  readonly system: readonly string[]
}

/**
 * Resolve every source's closure and merge them into one file map. Two sources may both bring
 * a library (a PaStiX ccx and the conda env share libgfortran); identical bytes are kept once,
 * different bytes at the same path are an error, because one of the two tools would load the
 * wrong build.
 */
export const plan = (format: BinaryFormat, sources: readonly Source[]): Staged => {
  const files = new Map<string, string>()
  const aliases = new Map<string, string>()
  const system = new Set<string>()
  const add = (dest: string, src: string) => {
    const existing = files.get(dest)
    if (existing === undefined) files.set(dest, src)
    else if (existing !== src && sha256(readFileSync(existing)) !== sha256(readFileSync(src))) {
      throw new Error(`${dest} differs between ${existing} and ${src}; bundle one build of it.`)
    }
  }
  for (const source of sources) {
    const view = prefixView(source.prefix, format)
    const natives = source.data.filter(isNativeModule)
    const result = closure(format, view, [...source.entries, ...natives])
    if (result.missing.length > 0) {
      const list = result.missing.map((m) => `  ${m.from} needs ${m.dep}`).join("\n")
      throw new Error(`Libraries not found in ${source.prefix}:\n${list}`)
    }
    for (const dep of result.system.keys()) system.add(dep)
    for (const [real, names] of result.files) {
      const [only] = names
      // One name: bundle the file under it. Several: under its real name, loaders rewritten.
      const name = names.size === 1 && only !== undefined ? only : posix.basename(real)
      if (names.size > 1) for (const alias of names) if (alias !== name) aliases.set(alias, name)
      add(posix.join(bundleFolder(posix.dirname(real)), name), join(source.prefix, real))
    }
    for (const rel of source.data) if (!isNativeModule(rel)) add(rel, join(source.prefix, rel))
    for (const [to, from] of source.renamed ?? []) {
      if (isNativeModule(to)) throw new Error(`${from}: only Python sources can be moved.`)
      add(to, join(source.prefix, from))
    }
  }
  return { files, aliases, system: [...system].toSorted() }
}

/** Copy the planned files, following symlinks so the bundle holds only regular files. */
export const copyPlanned = (staged: Staged, out: string): void => {
  for (const [dest, src] of staged.files) {
    const target = join(out, dest)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(src, target)
    chmodSync(target, statSync(src).mode & 0o777)
  }
}

/** Copy a folder of helper scripts (no bytecode caches). */
export const copyHelpers = (from: string, to: string): void => {
  mkdirSync(to, { recursive: true })
  for (const name of readdirSync(from)) {
    if (!name.endsWith(".py")) continue
    copyFileSync(join(from, name), join(to, name))
  }
}
