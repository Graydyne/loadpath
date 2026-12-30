/*
 * The CalculiX that scripts/build-ccx-pastix.sh builds from source is in no conda package. Its
 * prefix keeps a record of the build (share/loadpath-ccx/): the platform, the sha256 of each
 * input, the static libraries linked into ccx, the source tarballs, the licence texts of the
 * source-built parts, and each conda package's `info/` (its licence texts and recipe).
 * Packaging needs nothing outside the prefix. This turns the record into the licence components
 * that cover the bundled ccx, and refuses a record that is stale, incomplete, built for another
 * platform, or that names a static library with no
 * licence entry (static libraries are inside ccx, so no shared-library closure can see them).
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import {
  CALCULIX_LICENSE,
  type Component,
  type CondaRecord,
  condaComponent,
  readCondaRecords,
  withStandardTexts,
} from "./licenses.ts"
import { compareVersions, readBinary } from "./binary.ts"
import { RECORD_DIR, toolLayout } from "./layout.ts"
import { MACOS_MINIMUM, type Platform } from "./platform.ts"
import { type CcxBuild, type Licence, PASTIX_LICENCE, pastixBundleRefusal } from "./solvers.ts"

const SCRIPT = "scripts/build-ccx-pastix.sh"
const PINNED_SOURCE = "scripts/pinned-source.sh"
const PATCHES = "scripts/patches"

/** Repo-relative inputs of a build, in the order the script hashes them (patches sorted). */
export const buildInputs = (repo: string, p: Platform): readonly string[] => [
  `packaging/env/locks/ccx-pastix-${p}.txt`,
  `packaging/env/locks/ccx-pastix-build-${p}.txt`,
  SCRIPT,
  PINNED_SOURCE,
  ...readdirSync(join(repo, PATCHES))
    .filter((f) => f.endsWith(".patch"))
    .toSorted()
    .map((f) => `${PATCHES}/${f}`),
]

/** `sha256sum` output for the inputs: what the script writes to inputs.sha256. */
export const inputsDigest = (repo: string, p: Platform): string =>
  buildInputs(repo, p)
    .map(
      (rel) =>
        `${createHash("sha256")
          .update(readFileSync(join(repo, rel)))
          .digest("hex")}  ${rel}\n`,
    )
    .join("")

export interface BuildRecord {
  readonly platform: string
  readonly inputs: string
  /** Prefix-relative paths of the static libraries linked into ccx. */
  readonly staticLibs: readonly string[]
}

/** The record in `prefix`, or null when the prefix holds no source build of ccx. */
export const readRecord = (prefix: string): BuildRecord | null => {
  const dir = join(prefix, RECORD_DIR)
  if (!existsSync(dir)) return null
  const read = (name: string) => {
    const path = join(dir, name)
    if (!existsSync(path)) throw new Error(`${path} is missing: rerun scripts/build-ccx-pastix.sh.`)
    return readFileSync(path, "utf8")
  }
  return {
    platform: read("platform").trim(),
    inputs: read("inputs.sha256"),
    staticLibs: read("static-libs.txt")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== ""),
  }
}

/** The record's licence texts of the parts built from source. */
const TEXTS = {
  calculix: "licenses/CalculiX-gpl-2.0.txt",
  pastix: "licenses/PaStiX-LICENSE.txt",
  spm: "licenses/SPM-LICENSE.txt",
} as const

const pin = (name: string, script: string): string => {
  const value = new RegExp(`^${name}=(\\S+)$`, "m").exec(script)?.[1]
  if (value === undefined) throw new Error(`${SCRIPT} does not set ${name}.`)
  return value
}

/** The source tarballs ccx is built from, as the script pins them. */
const pinnedSources = (repo: string) => {
  const script = readFileSync(join(repo, SCRIPT), "utf8")
  const ccx = pin("CCX_VERSION", script)
  const pastix = pin("PASTIX_VERSION", script)
  return {
    calculix: {
      version: ccx,
      file: `ccx_${ccx}.src.tar.bz2`,
      sha256: pin("CCX_SHA256", script),
    },
    pastix: {
      version: pastix,
      file: `pastix-${pastix}.tar.gz`,
      sha256: pin("PASTIX_SHA256", script),
    },
  }
}

/** Why the record in `prefix` cannot be bundled for `p` with this repo's inputs, or null. */
const recordProblem = (
  prefix: string,
  record: BuildRecord,
  p: Platform,
  repo: string,
): string | null => {
  if (record.platform !== p)
    return `it was built for ${record.platform}, not ${p}: build ${p}'s on ${p}`
  if (record.inputs !== inputsDigest(repo, p))
    return `its locks, build script or patches changed since it was built (inputs.sha256): rerun ${SCRIPT}`
  const { calculix, pastix } = pinnedSources(repo)
  const kept = [...Object.values(TEXTS), `source/${calculix.file}`, `source/${pastix.file}`].map(
    (name) => join(prefix, RECORD_DIR, name),
  )
  const infos = readCondaRecords(prefix).map((r) => join(r.packageDir, "info"))
  const missing = [...kept, ...infos].find((path) => !existsSync(path))
  if (missing !== undefined) return `${missing} is missing: rerun ${SCRIPT}`
  return null
}

/**
 * The kind of ccx in `prefix` (null: the lock's own env): a source build with a record is the
 * PaStiX build. Throws when it is one and installers may not ship it.
 */
export const bundledCcxKind = (
  prefix: string | null,
  licence: Licence = PASTIX_LICENCE,
): CcxBuild["kind"] => {
  if (prefix === null || readRecord(prefix) === null) return "conda"
  const refusal = pastixBundleRefusal(licence)
  if (refusal !== null) throw new Error(`${prefix} holds the PaStiX ccx. ${refusal}`)
  return "pastix"
}

/** Why the PaStiX build in `prefix` cannot go into `p`'s bundle, or null when it can. */
export const pastixPrefixProblem = (prefix: string, p: Platform, repo: string): string | null => {
  const ccx = join(prefix, toolLayout(p).ccx)
  if (!existsSync(ccx)) return `${ccx} is missing`
  const record = readRecord(prefix)
  if (record === null) return `${prefix} has no build record (${RECORD_DIR})`
  const problem = recordProblem(prefix, record, p, repo)
  if (problem !== null) return `the build in ${prefix} is not current: ${problem}`
  const binary = readBinary(readFileSync(ccx))
  const minOs = binary?.format === "macho" ? binary.minOs : null
  if (minOs !== null && compareVersions(minOs, MACOS_MINIMUM) > 0)
    return `${ccx} needs macOS ${minOs}, but the oldest the installers support is ${MACOS_MINIMUM}`
  return null
}

/** The ccx a bundle takes: from `prefix`, or from the lock's env when `prefix` is null. */
export interface CcxChoice {
  readonly kind: CcxBuild["kind"]
  readonly prefix: string | null
}

/**
 * The ccx `p`'s bundle takes. An explicit --ccx is bundled as it is (build.ts says when it differs
 * from the plan); otherwise the plan decides. A PaStiX build that is missing, has no record, is
 * stale, lacks anything its licences need or needs a newer macOS stops the build here, before
 * anything is installed or staged.
 */
export const chooseCcx = (args: {
  readonly p: Platform
  readonly planned: CcxBuild
  readonly explicit: string | null
  readonly pastixPrefix: string
  readonly repo: string
  readonly licence?: Licence
}): CcxChoice => {
  const { p, planned, explicit, pastixPrefix, repo, licence } = args
  if (explicit !== null && bundledCcxKind(explicit, licence) === "conda")
    return { kind: "conda", prefix: explicit }
  if (explicit === null && planned.kind === "conda") return { kind: "conda", prefix: null }
  const prefix = explicit ?? pastixPrefix
  const problem = pastixPrefixProblem(prefix, p, repo)
  if (problem !== null) {
    throw new Error(
      `${explicit === null ? `packaging/src/solvers.ts ships the PaStiX ccx on ${p}` : "--ccx names a PaStiX ccx"}, ` +
        `but ${problem}. Build it with ${SCRIPT} --prefix ${prefix} (on ${p}), then run this again.`,
    )
  }
  return { kind: "pastix", prefix }
}

/**
 * How a person rebuilds ccx with their own PaStiX, which the LGPL-3.0 (section 4) lets them do:
 * the source offer prints it under PaStiX. Only ccx links PaStiX, and Loadpath runs whichever
 * ccx LOADPATH_CCX names, so a rebuilt ccx needs no change to the app.
 */
const RELINK: readonly string[] = [
  "To use your own or a modified PaStiX: put the recipe's files at their paths in a copy of the",
  `  Loadpath source (${SCRIPT}, ${PINNED_SOURCE}, ${PATCHES}/*.patch,`,
  "  packaging/env/locks/ccx-pastix*-<platform>.txt),",
  "  point PASTIX_URL and PASTIX_SHA256 in the script at your PaStiX (or drop its patch), run",
  `  ${SCRIPT} --prefix <folder>, and start Loadpath with LOADPATH_CCX=<folder>/bin/ccx.`,
  "  It needs micromamba, and builds on macOS and Linux; nothing else in Loadpath links PaStiX.",
]

/**
 * The parts of ccx built from source, by the static library they are linked from. CalculiX
 * itself is the ccx binary; a static library from a conda package (SPOOLES) gets that package's
 * component instead.
 */
const SOURCE_BUILT: ReadonlyMap<string, "pastix" | "spm"> = new Map([
  ["lib/libpastix.a", "pastix"],
  ["lib/libpastix_kernels.a", "pastix"],
  ["lib/libspm.a", "spm"],
])

/**
 * Every component in the ccx at `prefix`: CalculiX, then one per static library linked in.
 * Throws when the record is stale or a static library has no licence entry.
 */
export const ccxComponents = (
  prefix: string,
  p: Platform,
  repo: string,
  records: readonly CondaRecord[],
): Component[] => {
  const record = readRecord(prefix)
  if (record === null)
    throw new Error(`${prefix} has no ${RECORD_DIR}: build it with ${SCRIPT} --prefix ${prefix}.`)
  const problem = recordProblem(prefix, record, p, repo)
  if (problem !== null)
    throw new Error(`The PaStiX ccx in ${prefix} cannot be bundled: ${problem}.`)

  const inRecord = (name: string) => join(prefix, RECORD_DIR, name)
  const pinned = pinnedSources(repo)
  const pastixVersion = pinned.pastix.version
  const ccxVersion = pinned.calculix.version
  // The complete corresponding source (GPL-2.0 section 3a, LGPL-3.0 section 4) ships with the
  // binary: the two tarballs the script built from, checked against its pins.
  const tarballs = [pinned.calculix, pinned.pastix].map((s) => inRecord(`source/${s.file}`))
  const recipe = [...buildInputs(repo, p).map((rel) => join(repo, rel)), ...tarballs]
  const pastixTarball = `https://files.inria.fr/pastix/releases/v6/${pinned.pastix.file} (sha256 ${pinned.pastix.sha256})`
  const built = {
    pastix: {
      id: `pastix-${pastixVersion}`,
      name: "PaStiX (Loadpath's GMRES stall patch)",
      version: pastixVersion,
      license: "LGPL-3.0-or-later",
      home: "https://solverstack.gitlabpages.inria.fr/pastix/",
      source: [
        pastixTarball,
        "statically linked into ccx; built by the recipe of the CalculiX component",
        ...RELINK,
      ],
      texts: withStandardTexts(
        "LGPL-3.0-or-later",
        new Map([["LICENSE.txt", inRecord(TEXTS.pastix)]]),
      ),
      recipe: [],
    },
    spm: {
      id: `spm-${pastixVersion}`,
      name: "SPM (sparse matrix package, part of the PaStiX release)",
      version: pastixVersion,
      license: "CECILL-2.0",
      home: "https://gitlab.inria.fr/solverstack/spm",
      source: [
        pastixTarball,
        "statically linked into ccx; built by the recipe of the CalculiX component",
      ],
      texts: new Map([["LICENSE.txt", inRecord(TEXTS.spm)]]),
      recipe: [],
    },
  } satisfies Record<string, Component>

  const calculix: Component = {
    id: `calculix-${ccxVersion}-pastix`,
    name: `CalculiX ${ccxVersion} (built with PaStiX; Loadpath's LDL^T patch)`,
    version: ccxVersion,
    license: CALCULIX_LICENSE.license,
    note: CALCULIX_LICENSE.note,
    home: "https://www.dhondt.de/",
    source: [
      `https://www.dhondt.de/${pinned.calculix.file} (sha256 ${pinned.calculix.sha256})`,
      "built by build-ccx-pastix.sh with the patches and the conda lock files in recipe/",
      "the source tarballs of CalculiX and of PaStiX (with SPM) ship in recipe/ too",
    ],
    texts: new Map([["gpl-2.0.txt", inRecord(TEXTS.calculix)]]),
    recipe,
  }

  const owner = new Map(records.flatMap((r) => r.files.map((f) => [f, r] as const)))
  const unlicensed: string[] = []
  const linked = new Map<string, Component>()
  for (const lib of record.staticLibs) {
    const source = SOURCE_BUILT.get(lib)
    const conda = owner.get(lib)
    const component =
      source !== undefined
        ? built[source]
        : conda !== undefined
          ? condaComponent(conda, prefix)
          : undefined
    if (component === undefined) unlicensed.push(lib)
    else linked.set(component.id, component)
  }
  if (unlicensed.length > 0) {
    throw new Error(
      `ccx links static libraries with no licence entry: ${unlicensed.join(", ")}. Add them to ` +
        `SOURCE_BUILT in packaging/src/ccx-build.ts, or link them from a conda package.`,
    )
  }
  return [calculix, ...linked.values()]
}
