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
import { HELPERS_DIR, RECORD_DIR } from "./layout.ts"
import { MANIFEST, type Manifest } from "./manifest.ts"

/** The folder inside a tools bundle that holds the licences. */
export const LICENSES_DIR = "licenses"
export const LICENSE_INDEX = `${LICENSES_DIR}/index.json`
export const SOURCE_OFFER = "SOURCE-OFFER.txt"

/** Where people ask for source code: the project's public issue tracker. */
const SOURCE_REQUESTS = "https://github.com/Graydyne/loadpath/issues"

/** One installed conda package, from `<prefix>/conda-meta/<name>-<version>-<build>.json`. */
export interface CondaRecord {
  readonly name: string
  readonly version: string
  readonly license: string
  /** The package file it was installed from. */
  readonly url: string
  /** Prefix-relative paths, as conda lists them. */
  readonly files: readonly string[]
  /** The folder that holds the package's `info/`: its licence texts, recipe and metadata. */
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
  /** Why its licence differs from what its package metadata says. */
  readonly note?: string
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
    readonly note?: string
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

/** Whether every package of `prefix` is still extracted in the package cache it was linked from. */
export const packageCacheIntact = (prefix: string): boolean =>
  readCondaRecords(prefix).every((r) => existsSync(join(r.packageDir, "info")))

/**
 * The packages installed in `prefix`. A prefix with a build record (scripts/build-ccx-pastix.sh)
 * keeps each package's `info/` in it and is read from there alone; any other prefix's are in
 * micromamba's cache, which a micromamba upgrade deletes.
 */
export const readCondaRecords = (prefix: string): CondaRecord[] => {
  const meta = join(prefix, "conda-meta")
  const recorded = existsSync(join(prefix, RECORD_DIR))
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
        packageDir: recorded
          ? join(prefix, RECORD_DIR, "packages", posix.basename(f, ".json"))
          : packageDir,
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
const STANDARD_TEXTS = join(import.meta.dirname, "..", "licenses")

/**
 * Licences that are additions to another one, whose text must ship too: the LGPL-3.0 is "the GNU
 * GPL version 3, supplemented by the additional permissions" it lists, so it means nothing alone.
 */
const SUPPLEMENTS: ReadonlyMap<string, string> = new Map([
  ["LGPL-3.0-only", "GPL-3.0-only"],
  ["LGPL-3.0-or-later", "GPL-3.0-only"],
])

/** An SPDX licence id without its version qualifier: GPL-2.0-only and GPL-2.0-or-later are GPL-2.0. */
const baseId = (id: string): string => id.replace(/(-only|-or-later|\+)$/, "")

const standardTexts = (spdx: string): Map<string, string> =>
  new Map(
    (spdx.match(/[A-Za-z0-9.+-]+/g) ?? [])
      .filter((id) => !["AND", "OR", "WITH"].includes(id))
      .flatMap((id) => {
        const base = SUPPLEMENTS.get(id)
        return base === undefined ? [id] : [id, base]
      })
      .flatMap((id) => {
        // "-or-later" grants the same text as "-only": one file serves both.
        const file = [`${id}.txt`, `${baseId(id)}-only.txt`].find((f) =>
          existsSync(join(STANDARD_TEXTS, f)),
        )
        return file === undefined ? [] : [[file, join(STANDARD_TEXTS, file)] as const]
      }),
  )

/**
 * Texts for packages that ship none and name no licence with a standard text (conda-forge's
 * spooles says only "Public Domain"): package name to files in packaging/licenses.
 */
const PACKAGE_TEXTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["spooles", ["spooles-public-domain.txt"]],
])

/**
 * CalculiX's licence as its source headers state it (ccx_2.24.c: "either version 2 of the
 * License, or (at your option) any later version" is absent; it says "Free Software
 * Foundation(version 2);"). conda-forge's metadata says GPL-2.0-or-later.
 */
export const CALCULIX_LICENSE = {
  license: "GPL-2.0-only",
  note:
    'GPL-2.0-only as CalculiX\'s source headers state it (version 2, no "or later"); ' +
    "conda-forge's metadata says GPL-2.0-or-later.",
} as const

/** conda-forge licence metadata that the upstream sources contradict, by package name. */
const LICENSE_CORRECTIONS: ReadonlyMap<
  string,
  { readonly license: string; readonly note: string }
> = new Map([["calculix", CALCULIX_LICENSE]])

/** A library linked into another package's binaries, with its texts in packaging/licenses. */
interface StaticPart {
  readonly name: string
  readonly license: string
  readonly home: string | null
  readonly texts: readonly string[]
}

/**
 * Libraries a conda package links statically, by package name: they are inside its binaries,
 * where no shared-library closure sees them. Each is read from the package's rendered recipe,
 * which names the exact build it linked.
 */
const STATICALLY_LINKED: ReadonlyMap<string, readonly StaticPart[]> = new Map([
  [
    "calculix",
    [
      {
        name: "spooles",
        license: "Public Domain",
        home: "http://www.netlib.org/linalg/spooles/spooles.2.2.html",
        texts: ["spooles-public-domain.txt"],
      },
    ],
  ],
])

/** Files a conda package installs under another licence than its metadata names for all of it. */
interface FilePart {
  readonly name: string
  /** Matches the prefix-relative paths of the part's files. */
  readonly file: RegExp
  readonly license: string
  readonly home: string
  readonly note: string
}

/**
 * Parts of conda packages under their own licence, by package name: each matching file is
 * credited to the part alone, with the part's standard texts. conda-forge's libgcc says
 * GPL-3.0-only WITH GCC-exception-3.1 for every file, but GCC licenses libquadmath under the LGPL.
 */
export const FILE_LICENSES: ReadonlyMap<string, readonly FilePart[]> = new Map([
  [
    "libgcc",
    [
      {
        name: "libquadmath",
        file: /(^|\/)libquadmath[-.][^/]*$/i,
        license: "LGPL-2.1-or-later",
        home: "https://gcc.gnu.org/onlinedocs/libquadmath/",
        note:
          "LGPL-2.1-or-later as GCC's libquadmath/COPYING.LIB states it; conda-forge's libgcc " +
          "package, which installs it, says GPL-3.0-only WITH GCC-exception-3.1 for all its files.",
      },
    ],
  ],
])

const filePart = (r: CondaRecord, rel: string): FilePart | undefined =>
  FILE_LICENSES.get(r.name)?.find((part) => part.file.test(rel))

const filePartComponent = (r: CondaRecord, prefix: string, part: FilePart): Component => {
  const pkg = condaComponent(r, prefix)
  return {
    ...pkg,
    id: `${part.name}-${r.version}`,
    name: part.name,
    license: part.license,
    note: part.note,
    home: part.home,
    source: [`installed by conda-forge's ${r.name} ${r.version}`, ...pkg.source],
    texts: withStandardTexts(part.license, new Map()),
  }
}

/** `texts` plus the standard texts `spdx` names (and the ones they supplement) it lacks. */
export const withStandardTexts = (
  spdx: string,
  texts: ReadonlyMap<string, string>,
): Map<string, string> => {
  const out = new Map(texts)
  for (const [name, path] of standardTexts(spdx)) if (!out.has(name)) out.set(name, path)
  return out
}

/** A conda package as a component: its licence files, its recipe and where its source is. */
export const condaComponent = (r: CondaRecord, prefix: string): Component => {
  const info = join(r.packageDir, "info")
  // Without a build record, licence texts live only in the package cache; a moved or cleaned cache
  // (a micromamba upgrade) would otherwise look like a package that ships no licence.
  if (!existsSync(info)) {
    throw new Error(
      `${r.name}'s extracted package ${r.packageDir} is gone (micromamba's package cache moved or ` +
        `was cleaned): reinstall ${prefix}.`,
    )
  }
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
  const recipe = join(info, "recipe")
  const correction = LICENSE_CORRECTIONS.get(r.name)
  const license = correction?.license ?? r.license
  return {
    id: `${r.name}-${r.version}`,
    name: r.name,
    version: r.version,
    license,
    ...(correction === undefined ? {} : { note: correction.note }),
    home: text(about, "home") ?? text(about, "dev_url"),
    source: [
      ...(text(about, "dev_url") === null ? [] : [`upstream: ${text(about, "dev_url")}`]),
      ...(feedstock === null
        ? []
        : [`conda-forge recipe: ${feedstock}${commit === null ? "" : `/tree/${commit}/recipe`}`]),
      `conda package: ${r.url}`,
    ],
    texts: withStandardTexts(
      license,
      new Map([
        ...texts,
        ...(PACKAGE_TEXTS.get(r.name) ?? []).map((f) => [f, join(STANDARD_TEXTS, f)] as const),
      ]),
    ),
    recipe:
      isCopyleft(license) && existsSync(recipe)
        ? readdirSync(recipe).map((f) => join(recipe, f))
        : [],
  }
}

/**
 * A conda package's components: its own, then one per library it links statically (named in
 * STATICALLY_LINKED, version and build from its rendered recipe). Throws when the recipe does not
 * name the build of a library it should link.
 */
const condaComponents = (r: CondaRecord, prefix: string): Component[] => {
  const linked = STATICALLY_LINKED.get(r.name) ?? []
  if (linked.length === 0) return [condaComponent(r, prefix)]
  const rendered = join(r.packageDir, "info", "recipe", "rendered_recipe.yaml")
  const recipe = existsSync(rendered) ? readFileSync(rendered, "utf8") : ""
  return [
    condaComponent(r, prefix),
    ...linked.map(({ name, license, home, texts }): Component => {
      const match = new RegExp(
        `^\\s*url: (https://\\S+/${name}-([^-/]+)-[^-/]+\\.(?:conda|tar\\.bz2))\\s*$`,
        "m",
      ).exec(recipe)
      if (match?.[1] === undefined || match[2] === undefined) {
        throw new Error(
          `${r.name} links ${name} statically, but ${rendered} does not name the ${name} build ` +
            `it linked: add its licence another way.`,
        )
      }
      return {
        id: `${name}-${match[2]}`,
        name,
        version: match[2],
        license,
        home,
        source: [`statically linked into ${r.name} ${r.version}`, `conda package: ${match[1]}`],
        texts: new Map(texts.map((f) => [f, join(STANDARD_TEXTS, f)] as const)),
        recipe: [],
      }
    }),
  ]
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
 * Trace every bundled file to the conda package that installed it in its prefix, or to the ones
 * of `extra` that name its origin (a tool built from source: one component per library linked
 * into it). Paths compare case-insensitively: a Windows prefix installed on macOS may differ in
 * case from its conda-meta (Lib vs lib).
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
  const fromRecord = new Map<CondaRecord, readonly Component[]>()
  const uncovered: string[] = []
  for (const [dest, o] of origin) {
    const built = extra
      .filter((e) => e.origin.prefix === o.prefix && e.origin.rel === o.rel)
      .map((e) => e.component)
    const record = owner.get(o.prefix)?.get(o.rel.toLowerCase())
    const part = record === undefined ? undefined : filePart(record, o.rel)
    if (built.length === 0 && record !== undefined && part === undefined && !fromRecord.has(record))
      fromRecord.set(record, condaComponents(record, o.prefix))
    const covering: readonly (Component | undefined)[] =
      built.length > 0
        ? built
        : record === undefined
          ? [undefined]
          : part !== undefined
            ? [filePartComponent(record, o.prefix, part)]
            : (fromRecord.get(record) ?? [])
    for (const component of covering) {
      if (component === undefined) {
        uncovered.push(dest)
        continue
      }
      const entry = components.get(component.id) ?? { component, files: [] }
      entry.files.push(dest)
      components.set(component.id, entry)
    }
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
        ...(c.note === undefined ? {} : { note: c.note }),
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
  const wrongTexts = licenseTextProblems(index, bundleText(bundle))
  if (wrongTexts.length > 0) {
    throw new Error(
      `${wrongTexts.join("\n")}\nAdd packaging/licenses/<SPDX id>.txt (the licence's own text) for each.`,
    )
  }
  writeFileSync(join(bundle, LICENSE_INDEX), `${JSON.stringify(index, null, 1)}\n`)
  writeFileSync(join(bundle, LICENSES_DIR, SOURCE_OFFER), sourceOffer(index))
  return index
}

/** A reader of `bundle`'s files for licenseTextProblems: the text, or null when it is not there. */
export const bundleText =
  (bundle: string) =>
  (path: string): string | null =>
    existsSync(join(bundle, path)) ? readFileSync(join(bundle, path), "latin1") : null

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
    // The LGPL-3.0 is a set of permissions added to the GPL-3.0: shipped alone it grants nothing.
    if (
      /\bLGPL-3\.0/.test(c.license) &&
      !c.texts.some((t) => /(^|[^L])GPL-3\.0/.test(posix.basename(t)))
    )
      problems.push(`${c.id} (${c.license}) ships no GPL-3.0 text, which the LGPL-3.0 supplements`)
  }
  return problems
}

/**
 * How to recognise each copyleft licence's own text, by SPDX id without `-only`/`-or-later`: its
 * title as the FSF, Mozilla and CeCILL publish it. A copyleft licence obliges us to ship its text,
 * and a component's files (a README, a short header) do not always hold it.
 */
const LICENSE_TITLES: ReadonlyMap<string, { readonly name: string; readonly title: RegExp }> =
  new Map([
    ["GPL-2.0", { name: "GNU GPL 2", title: /GNU GENERAL PUBLIC LICENSE\s+Version 2\b/i }],
    ["GPL-3.0", { name: "GNU GPL 3", title: /GNU GENERAL PUBLIC LICENSE\s+Version 3\b/i }],
    [
      "LGPL-2.0",
      { name: "GNU LGPL 2", title: /GNU (LIBRARY|LESSER) GENERAL PUBLIC LICENSE\s+Version 2\b/i },
    ],
    [
      "LGPL-2.1",
      { name: "GNU LGPL 2.1", title: /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/i },
    ],
    ["LGPL-3.0", { name: "GNU LGPL 3", title: /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3\b/i }],
    [
      "CECILL-2.0",
      { name: "CeCILL 2.0", title: /CeCILL FREE SOFTWARE LICENSE AGREEMENT[\s\S]*?Version 2\.0/i },
    ],
    ["CECILL-C", { name: "CeCILL-C", title: /CeCILL-C FREE SOFTWARE LICENSE AGREEMENT/i }],
    [
      "MPL-1.1",
      { name: "Mozilla Public License 1.1", title: /MOZILLA PUBLIC LICENSE\s+Version 1\.1/i },
    ],
    [
      "MPL-2.0",
      { name: "Mozilla Public License 2.0", title: /Mozilla Public License,?\s+Version 2\.0/i },
    ],
  ])

/**
 * Components whose licence texts do not include the copyleft licence they name: for an `OR`, one
 * alternative's licences must all be there. `read` gives a bundle file's text, or null.
 */
export const licenseTextProblems = (
  index: LicenseIndex,
  read: (bundlePath: string) => string | null,
): string[] =>
  index.components.flatMap((c) => {
    const texts = c.texts.map(read).filter((t): t is string => t !== null)
    const alternatives = c.license
      .replaceAll(/[()]/g, " ")
      .split(/\s+OR\s+/)
      .map((alt) =>
        alt
          .split(/\s+AND\s+/)
          .map((term) => term.trim().split(/\s+WITH\s+/)[0] ?? "")
          .filter((id) => id !== ""),
      )
    const verdicts = alternatives.map((ids) => {
      const unknown = ids.filter((id) => isCopyleft(id) && !LICENSE_TITLES.has(baseId(id)))
      const missing = ids
        .map((id) => LICENSE_TITLES.get(baseId(id)))
        .filter((rule) => rule !== undefined && !texts.some((t) => rule.title.test(t)))
        .map((rule) => rule?.name ?? "")
      return { unknown, missing }
    })
    if (verdicts.some((v) => v.unknown.length === 0 && v.missing.length === 0)) return []
    const first = verdicts[0] ?? { unknown: [], missing: [] }
    const head = `${c.id} (${c.license})`
    return first.unknown.length > 0
      ? first.unknown.map(
          (id) =>
            `${head}: no rule recognises the text of ${id}; add one to LICENSE_TITLES in packaging/src/licenses.ts`,
        )
      : first.missing.map((name) => `${head} ships no text of the ${name} licence`)
  })

/**
 * Components the installer's licence folder leaves out: THIRD-PARTY-LICENSES.txt must name every
 * one, SOURCE-OFFER.txt must offer every copyleft one (notices.ts writes both from the index).
 */
export const noticeProblems = (index: LicenseIndex, thirdParty: string, offer: string): string[] =>
  index.components.flatMap((c) => [
    ...(thirdParty.includes(`${c.name} ${c.version}\n`)
      ? []
      : [`THIRD-PARTY-LICENSES.txt does not name ${c.name} ${c.version}`]),
    ...(!isCopyleft(c.license) || offer.includes(`${c.name} ${c.version} (${c.license})\n`)
      ? []
      : [`${SOURCE_OFFER} does not offer ${c.name} ${c.version}`]),
  ])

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
