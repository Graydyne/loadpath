/*
 * Licences and source of everything in a tools bundle, from the conda metadata of the prefixes
 * the files were copied from. Each bundled file is traced to the package that installed it; that
 * package's licence texts, build recipe (for copyleft licences) and source location go into
 * `tools/licenses/`, and `tools/licenses/index.json` records which component covers which file.
 * A file no component covers, or a component with no licence text, fails the build, and verify
 * and the installer's afterPack hook re-check the index against the manifest.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { join, posix, relative, sep } from "node:path"
import { HELPERS_DIR } from "./layout.ts"
import { MANIFEST, type Manifest } from "./manifest.ts"

/** The folder inside a tools bundle that holds the licences. */
export const LICENSES_DIR = "licenses"
export const LICENSE_INDEX = `${LICENSES_DIR}/index.json`
export const SOURCE_OFFER = "SOURCE-OFFER.txt"

/** Where people ask for source code: the project's public issue tracker. */
export const SOURCE_REQUESTS = "https://github.com/tylergibbs1/loadpath/issues"

/** One installed conda package, from `<prefix>/conda-meta/<name>-<version>-<build>.json`. */
export interface CondaRecord {
  readonly name: string
  readonly version: string
  readonly license: string
  /** The package file it was installed from. */
  readonly url: string
  /** Prefix-relative paths, as conda lists them. */
  readonly files: readonly string[]
  /** The extracted package in micromamba's cache (holds `info/`). */
  readonly packageDir: string
}

/** Something bundled under one licence: a conda package or a tool built from source. */
export interface Component {
  readonly id: string
  readonly name: string
  readonly version: string
  /** SPDX expression. */
  readonly license: string
  readonly home: string | null
  /** Where its corresponding source is, one line each. */
  readonly source: readonly string[]
  /** Licence texts: file name in the bundle to the absolute file to copy. */
  readonly texts: ReadonlyMap<string, string>
  /** Build recipe files and folders (scripts, patches), shipped for copyleft components. */
  readonly recipe: readonly string[]
}

/** tools/licenses/index.json */
export interface LicenseIndex {
  readonly schema: 1
  readonly components: readonly {
    readonly id: string
    readonly name: string
    readonly version: string
    readonly license: string
    readonly home: string | null
    readonly source: readonly string[]
    /** Bundle-relative paths of its licence texts. */
    readonly texts: readonly string[]
    /** Bundle-relative folder of its build recipe, or null. */
    readonly recipe: string | null
    /** Bundle-relative paths of the files it covers. */
    readonly files: readonly string[]
  }[]
}

/** Licences that require the source to be offered with the binaries (GPL, LGPL, MPL, ...). */
export const isCopyleft = (spdx: string): boolean =>
  /\b(A?GPL|LGPL|MPL|EPL|CDDL|EUPL|CECILL|OSL)\b/i.test(spdx)

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"))

const field = (o: unknown, key: string): unknown =>
  typeof o === "object" && o !== null ? (o as Record<string, unknown>)[key] : undefined

const text = (o: unknown, key: string): string | null => {
  const v = field(o, key)
  return typeof v === "string" && v !== "" ? v : null
}

export const readCondaRecords = (prefix: string): CondaRecord[] => {
  const meta = join(prefix, "conda-meta")
  if (!existsSync(meta)) return []
  return readdirSync(meta)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const m = readJson(join(meta, f))
      const files = field(m, "files")
      const name = text(m, "name")
      const version = text(m, "version")
      const packageDir = text(m, "extracted_package_dir")
      if (name === null || version === null || packageDir === null || !Array.isArray(files)) {
        throw new Error(`${join(meta, f)} is not a conda-meta record this build can read.`)
      }
      return {
        name,
        version,
        license: text(m, "license") ?? "unknown",
        url: text(m, "url") ?? "",
        files: files.filter((x): x is string => typeof x === "string"),
        packageDir,
      }
    })
}

/** Files under `dir`, as POSIX paths relative to it. */
const listTree = (dir: string, sub = ""): string[] =>
  existsSync(join(dir, sub))
    ? readdirSync(join(dir, sub)).flatMap((f) => {
        const rel = sub === "" ? f : `${sub}/${f}`
        return statSync(join(dir, rel)).isDirectory() ? listTree(dir, rel) : [rel]
      })
    : []

/**
 * Standard texts for licences that packages name but do not ship (GCC's runtime libraries ship
 * only the exception; FreeType's packages ship nothing): packaging/licenses/<SPDX id>.txt.
 */
export const STANDARD_TEXTS = join(import.meta.dirname, "..", "licenses")

const standardTexts = (spdx: string): Map<string, string> =>
  new Map(
    (spdx.match(/[A-Za-z0-9.+-]+/g) ?? [])
      .filter((id) => !["AND", "OR", "WITH"].includes(id))
      .map((id) => [`${id}.txt`, join(STANDARD_TEXTS, `${id}.txt`)] as const)
      .filter(([, path]) => existsSync(path)),
  )

/** A conda package as a component: its licence files, its recipe and where its source is. */
export const condaComponent = (r: CondaRecord, prefix: string): Component => {
  const info = join(r.packageDir, "info")
  const about = existsSync(join(info, "about.json")) ? readJson(join(info, "about.json")) : {}
  const extra = field(about, "extra")
  const feedstock = text(extra, "remote_url")
  const commit = text(extra, "sha")
  const texts = new Map<string, string>()
  const licenses = join(info, "licenses")
  // Nested texts keep their folders in the name: libraw/LICENSE.LGPL -> libraw-LICENSE.LGPL.
  for (const f of listTree(licenses)) texts.set(f.replaceAll("/", "-"), join(licenses, f))
  // Some packages install their texts instead (GCC's runtime: share/licenses/<pkg>/...).
  for (const f of r.files.filter((p) => /(^|\/)share\/licenses\//i.test(p))) {
    if (existsSync(join(prefix, f))) texts.set(posix.basename(f), join(prefix, f))
  }
  for (const [name, path] of standardTexts(r.license)) if (!texts.has(name)) texts.set(name, path)
  const recipe = join(info, "recipe")
  return {
    id: `${r.name}-${r.version}`,
    name: r.name,
    version: r.version,
    license: r.license,
    home: text(about, "home") ?? text(about, "dev_url"),
    source: [
      ...(text(about, "dev_url") === null ? [] : [`upstream: ${text(about, "dev_url")}`]),
      ...(feedstock === null
        ? []
        : [`conda-forge recipe: ${feedstock}${commit === null ? "" : `/tree/${commit}/recipe`}`]),
      `conda package: ${r.url}`,
    ],
    texts,
    recipe:
      isCopyleft(r.license) && existsSync(recipe)
        ? readdirSync(recipe).map((f) => join(recipe, f))
        : [],
  }
}

/** Where a bundled file came from: the prefix and the prefix-relative path. */
export interface Origin {
  readonly prefix: string
  readonly rel: string
}

/** The origin of each staged file (bundle path to absolute source), given the source prefixes. */
export const origins = (
  staged: ReadonlyMap<string, string>,
  prefixes: readonly string[],
): Map<string, Origin> => {
  const out = new Map<string, Origin>()
  for (const [dest, src] of staged) {
    for (const prefix of prefixes) {
      const rel = relative(prefix, src).split(sep).join("/")
      if (!rel.startsWith("..") && !posix.isAbsolute(rel)) {
        out.set(dest, { prefix, rel })
        break
      }
    }
  }
  return out
}

export interface Attribution {
  /** Components with the bundle files each covers, sorted by id. */
  readonly components: readonly { readonly component: Component; readonly files: string[] }[]
  /** Bundle files no component covers. */
  readonly uncovered: readonly string[]
}

/**
 * Trace every bundled file to the conda package that installed it in its prefix, or to one of
 * `extra` (tools built from source, matched by origin). Paths compare case-insensitively: a
 * Windows prefix installed on macOS may differ in case from its conda-meta (Lib vs lib).
 */
export const attribute = (
  origin: ReadonlyMap<string, Origin>,
  records: ReadonlyMap<string, readonly CondaRecord[]>,
  extra: readonly { readonly origin: Origin; readonly component: Component }[] = [],
): Attribution => {
  const owner = new Map<string, Map<string, CondaRecord>>()
  for (const [prefix, list] of records) {
    const byPath = new Map<string, CondaRecord>()
    for (const r of list) for (const f of r.files) byPath.set(f.toLowerCase(), r)
    owner.set(prefix, byPath)
  }
  const components = new Map<string, { component: Component; files: string[] }>()
  const fromRecord = new Map<CondaRecord, Component>()
  const uncovered: string[] = []
  for (const [dest, o] of origin) {
    const built = extra.find((e) => e.origin.prefix === o.prefix && e.origin.rel === o.rel)
    const record = owner.get(o.prefix)?.get(o.rel.toLowerCase())
    if (record !== undefined && !fromRecord.has(record))
      fromRecord.set(record, condaComponent(record, o.prefix))
    const component =
      built?.component ?? (record === undefined ? undefined : fromRecord.get(record))
    if (component === undefined) {
      uncovered.push(dest)
      continue
    }
    const entry = components.get(component.id) ?? { component, files: [] }
    entry.files.push(dest)
    components.set(component.id, entry)
  }
  return {
    components: [...components.values()].toSorted((a, b) =>
      a.component.id.localeCompare(b.component.id),
    ),
    uncovered: uncovered.toSorted(),
  }
}

/**
 * Copy each component's licence texts and recipe into `<bundle>/licenses/<id>/`, and write the
 * index and the source offer. Throws when a file has no component or a component no text.
 */
export const writeLicenses = (bundle: string, attribution: Attribution): LicenseIndex => {
  if (attribution.uncovered.length > 0) {
    throw new Error(
      `No conda package or known build covers these bundled files:\n  ${attribution.uncovered.join("\n  ")}`,
    )
  }
  const index: LicenseIndex = {
    schema: 1,
    components: attribution.components.map(({ component: c, files }) => {
      const dir = `${LICENSES_DIR}/${c.id}`
      const texts = [...c.texts].map(([name, from]) => {
        mkdirSync(join(bundle, dir), { recursive: true })
        cpSync(from, join(bundle, dir, name))
        return `${dir}/${name}`
      })
      for (const from of c.recipe) {
        cpSync(from, join(bundle, dir, "recipe", posix.basename(from.split(sep).join("/"))), {
          recursive: true,
        })
      }
      return {
        id: c.id,
        name: c.name,
        version: c.version,
        license: c.license,
        home: c.home,
        source: c.source,
        texts,
        recipe: c.recipe.length === 0 ? null : `${dir}/recipe`,
        files: files.toSorted(),
      }
    }),
  }
  const missing = index.components.filter((c) => c.texts.length === 0)
  if (missing.length > 0) {
    throw new Error(
      `No licence text for ${missing.map((c) => `${c.id} (${c.license})`).join(", ")}: add ` +
        `packaging/licenses/<SPDX id>.txt for the licence it names.`,
    )
  }
  writeFileSync(join(bundle, LICENSE_INDEX), `${JSON.stringify(index, null, 1)}\n`)
  writeFileSync(join(bundle, LICENSES_DIR, SOURCE_OFFER), sourceOffer(index))
  return index
}

/** Bundle files that are Loadpath's own or the licence bundle itself: covered by Loadpath's licence. */
const isOwn = (path: string): boolean =>
  path === MANIFEST || path.startsWith(`${HELPERS_DIR}/`) || path.startsWith(`${LICENSES_DIR}/`)

/**
 * Problems with a bundle's licences: a file the index does not cover, a component without a
 * licence text, or a copyleft component without a recipe or source. Empty when complete.
 */
export const licenseProblems = (manifest: Manifest, index: LicenseIndex): string[] => {
  const covered = new Set(index.components.flatMap((c) => c.files))
  const onDisk = new Set(manifest.files.map((f) => f.path))
  const problems = manifest.files
    .map((f) => f.path)
    .filter((p) => !isOwn(p) && !covered.has(p))
    .map((p) => `${p} has no licence`)
  for (const c of index.components) {
    if (c.texts.length === 0) problems.push(`${c.id} (${c.license}) has no licence text`)
    for (const t of c.texts) if (!onDisk.has(t)) problems.push(`${t} is missing`)
    if (isCopyleft(c.license) && c.recipe === null && c.source.length === 0)
      problems.push(`${c.id} (${c.license}) has no source offer`)
  }
  return problems
}

/** The written offer and the source of every copyleft component. */
export const sourceOffer = (index: LicenseIndex): string => {
  const copyleft = index.components.filter((c) => isCopyleft(c.license))
  const lines = [
    "Source code for the copyleft components bundled with Loadpath",
    "",
    "Loadpath runs CalculiX, Gmsh and the libraries they need as separate programs. Some of them",
    "are licensed under the GNU GPL, the GNU LGPL or other licences that require their source",
    "code to be available to you. Each is listed below with the exact package it was taken from",
    "and the recipe that built it. The recipes, with their patches and build scripts, are",
    "included next to this file in tools/licenses/<component>/recipe.",
    "",
    "Written offer: for at least three years after this version of Loadpath was last",
    "distributed, anyone who has it may obtain the complete corresponding source code of any",
    "component below, on a medium customarily used for software interchange, for no more than",
    "the cost of physically performing the distribution. Ask by opening an issue at",
    `${SOURCE_REQUESTS} titled "Source request", naming the Loadpath version and the component.`,
    "",
  ]
  for (const c of copyleft) {
    lines.push(`${c.name} ${c.version} (${c.license})`)
    for (const s of c.source) lines.push(`  ${s}`)
    if (c.recipe !== null) lines.push(`  recipe in this bundle: tools/${c.recipe}`)
    lines.push("")
  }
  return `${lines.join("\n")}`
}
