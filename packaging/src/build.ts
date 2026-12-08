/*
 * Build the tools bundle the installers ship:
 *
 *   node packaging/src/build.ts [--platform win-64] [--ccx <prefix>/bin/ccx] [--pyc] [--env-dir <dir>]
 *
 * 1. Install packaging/env/locks/<platform>.txt into .tools/<platform> (micromamba --platform,
 *    conda-forge packages only; reused while the lock is unchanged; --env-dir installs it under
 *    another folder, e.g. outside a git worktree). --platform defaults to this
 *    machine's; win-64 builds anywhere, since Windows binaries need no relocation or stripping.
 * 2. Stage ccx, gmsh, Python with numpy and the gmsh module, and their native closure, into
 *    packaging/build/<os>-<arch>/tools, plus the mesher's helper scripts. Which ccx is the
 *    platform's row in solvers.ts: the PaStiX build in .tools/ccx-pastix
 *    (scripts/build-ccx-pastix.sh, which must be current: ccx-build.ts) or the lock's conda ccx.
 *    (PASTIX_LICENCE in solvers.ts is cleared; set back to blocked, a PaStiX build is refused.)
 * 3. Make every binary relocatable (rpaths, install names), strip local and debug symbols, and
 *    prove the result by re-resolving the closure inside the bundle alone. A Mach-O that needs a
 *    macOS newer than MACOS_MINIMUM fails the build.
 * 4. --pyc: precompile Python bytecode (+15 MB on osx-arm64, about 0.5 s faster per Python
 *    start). Off by default: the mesher runs Python with PYTHONDONTWRITEBYTECODE, so the signed,
 *    read-only bundle is never written to either way.
 * 5. Trace every file to the conda package (or source build) it came from and copy their
 *    licence texts, recipes and a source offer into tools/licenses (see licenses.ts).
 * 6. Write tools/manifest.json: tool paths, versions, linear solvers, sizes and the sha256 of
 *    every file.
 *
 * --ccx bundles another CalculiX instead (any ccx inside a conda-layout prefix, whose libraries
 * are taken from that prefix), for people packaging their own; the build says when that differs
 * from the platform's row in solvers.ts, and verify.ts then fails its solver check.
 */
import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, posix, resolve } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { compareVersions, dllNamesIn, readBinary } from "./binary.ts"
import { bundledCcxKind, ccxComponents, readRecord } from "./ccx-build.ts"
import { checkoutOf } from "./checkout.ts"
import { closure } from "./closure.ts"
import { HELPERS_DIR, isNativeModule, toolLayout, toolPaths } from "./layout.ts"
import {
  attribute,
  licenseProblems,
  origins,
  packageCacheIntact,
  readCondaRecords,
  writeLicenses,
} from "./licenses.ts"
import { lockPath } from "./lock.ts"
import { MANIFEST, type Manifest, describeFiles, listFiles, sha256 } from "./manifest.ts"
import {
  MACOS_MINIMUM,
  type Platform,
  builderTarget,
  formatOf,
  hostPlatform,
  parsePlatform,
} from "./platform.ts"
import { CCX_BUILDS, SOLVERS } from "./solvers.ts"
import { absoluteRefs, applyFix, planFix } from "./rpath.ts"
import {
  type Source,
  copyHelpers,
  copyPlanned,
  crossInstalledPython,
  plan,
  prefixView,
  pythonFiles,
} from "./stage.ts"

const PACKAGING = join(dirname(fileURLToPath(import.meta.url)), "..")
const REPO = join(PACKAGING, "..")
const TOOLS_DIR = checkoutOf(REPO).tools
export const BUILD_DIR = join(PACKAGING, "build")
export const bundleDir = (p: Platform): string => join(BUILD_DIR, builderTarget(p), "tools")

const log = (message: string) => console.warn(`packaging: ${message}`)
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`

/** Version of a package in a lock file, from its `<name>-<version>-<build>.conda` file name. */
export const lockedVersion = (lock: string, name: string): string => {
  const match = new RegExp(`/${name}-([^-/]+)-[^-/]+\\.(?:conda|tar\\.bz2)#`).exec(lock)
  if (match?.[1] === undefined) throw new Error(`${name} is not in the lock file`)
  return match[1]
}

/**
 * Whether this machine can build `target`'s bundle. Relocation and stripping run the target
 * format's own tools (install_name_tool, patchelf), so Mach-O and ELF bundles build on their own
 * OS; PE needs neither, so a Windows bundle builds anywhere.
 */
export const canBuild = (target: Platform, host: Platform | null): boolean =>
  target === host ||
  formatOf(target) === "pe" ||
  (host !== null && formatOf(host) === formatOf(target))

/** The conda prefix the lock is installed into. */
export const envDir = (p: Platform, root: string = TOOLS_DIR): string => join(root, p)

/** Where scripts/build-ccx-pastix.sh builds by default: the ccx a PaStiX platform bundles. */
export const PASTIX_CCX_PREFIX = join(TOOLS_DIR, "ccx-pastix")

const ensureEnv = (p: Platform, lock: string, root?: string): string => {
  const env = envDir(p, root)
  const stamp = join(env, ".loadpath-lock-sha256")
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === sha256(lock) && packageCacheIntact(env))
    return env
  rmSync(env, { recursive: true, force: true })
  log(`installing ${lockPath(p)} into ${env}`)
  execFileSync(
    "micromamba",
    ["create", "--yes", "--quiet", "--platform", p, "--prefix", env, "--file", lockPath(p)],
    { stdio: ["ignore", "ignore", "inherit"] },
  )
  writeFileSync(stamp, sha256(lock))
  return env
}

const bytes = (root: string, keep: (rel: string) => boolean = () => true): number =>
  listFiles(root)
    .filter(keep)
    .reduce((sum, rel) => sum + lstatSync(join(root, rel)).size, 0)

/** FreeCAD-Bundle's trim: drop include/, static libs, bytecode, conda-meta and unlisted bin/. */
const freecadStyle = (p: Platform) => {
  const layout = toolLayout(p)
  const keepBins = new Set([layout.ccx, layout.gmsh, layout.python, "bin/python3.12"])
  return (rel: string) =>
    !rel.startsWith("include/") &&
    !rel.startsWith("Library/include/") &&
    !rel.startsWith("conda-meta/") &&
    !rel.endsWith(".a") &&
    !rel.endsWith(".pyc") &&
    !(rel.startsWith("bin/") && !keepBins.has(rel))
}

/** Drop local and debug symbols (exported ones stay, Python's extension modules need them). */
const stripSymbols = (p: Platform, file: string) => {
  const quiet = { stdio: "ignore" } as const
  if (formatOf(p) === "macho") {
    execFileSync("strip", ["-x", "-S", file], quiet)
    execFileSync("codesign", ["--force", "--sign", "-", file], quiet)
  } else if (formatOf(p) === "elf") {
    execFileSync("strip", ["--strip-unneeded", file], quiet)
  }
}

const fixAndCheck = (
  p: Platform,
  out: string,
  entries: readonly string[],
  aliases: ReadonlyMap<string, string>,
) => {
  const view = prefixView(out, formatOf(p))
  const binaries = listFiles(out).filter((rel) => view.inspect(rel) !== null)
  let fixed = 0
  for (const rel of binaries) {
    const b = view.inspect(rel)
    const fix = b === null ? null : planFix(rel, b, aliases)
    if (fix === null) continue
    applyFix(out, fix)
    fixed++
  }
  for (const rel of binaries) stripSymbols(p, join(out, rel))
  const tooNew = binaries.flatMap((rel) => {
    const b = view.inspect(rel)
    return b?.format === "macho" && b.minOs !== null && compareVersions(b.minOs, MACOS_MINIMUM) > 0
      ? [`  ${rel} needs macOS ${b.minOs}`]
      : []
  })
  if (tooNew.length > 0) {
    throw new Error(
      `These binaries do not run on macOS ${MACOS_MINIMUM}, the oldest the installers support ` +
        `(build them with MACOSX_DEPLOYMENT_TARGET=${MACOS_MINIMUM}):\n${tooNew.join("\n")}`,
    )
  }
  log(
    formatOf(p) === "pe"
      ? `${binaries.length} binaries (PE: nothing to strip or relocate)`
      : `${binaries.length} binaries stripped, ${fixed} relocated`,
  )
  // Re-read from disk and resolve again inside the bundle only: proof that it is self-contained.
  const fresh = prefixView(out, formatOf(p))
  const refs = binaries.flatMap((rel) => {
    const b = fresh.inspect(rel)
    return b === null ? [] : absoluteRefs(b).map((ref) => `${rel}: ${ref}`)
  })
  if (refs.length > 0) throw new Error(`Absolute paths left in the bundle:\n${refs.join("\n")}`)
  const natives = listFiles(out).filter(isNativeModule)
  const result = closure(formatOf(p), fresh, [...entries, ...natives])
  if (result.missing.length > 0) {
    const list = result.missing.map((m) => `  ${m.from} needs ${m.dep}`).join("\n")
    throw new Error(`The bundle does not resolve on its own:\n${list}`)
  }
}

/** DLLs a bundled binary names that may stay out of the bundle, and why. */
const NAMED_NOT_NEEDED: ReadonlyMap<string, string> = new Map([
  ["python3.dll", "the stable-ABI shim: only abi3 extension modules load it, and none is bundled"],
])

/**
 * A Windows binary can LoadLibrary a DLL by name, which no import table shows: the closure
 * misses it and the tool fails on the user's machine (MKL's kernels did). Fail when a bundled
 * binary names a DLL the prefix has but the bundle does not.
 */
const checkNamedDlls = (out: string, env: string) => {
  const inEnv = new Set(listFiles(env).map((f) => posix.basename(f).toLowerCase()))
  const bundled = listFiles(out)
  const have = new Set(bundled.map((f) => posix.basename(f).toLowerCase()))
  const problems = bundled
    .filter((rel) => /\.(dll|exe|pyd)$/i.test(rel))
    .flatMap((rel) =>
      dllNamesIn(readFileSync(join(out, rel)))
        .filter((dll) => inEnv.has(dll) && !have.has(dll) && !NAMED_NOT_NEEDED.has(dll))
        .map((dll) => `  ${rel} names ${dll}`),
    )
  if (problems.length > 0) {
    throw new Error(
      `Bundled binaries name DLLs the bundle lacks (loaded at run time, so the closure cannot see them):\n${problems.join("\n")}`,
    )
  }
}

const main = () => {
  const { values } = parseArgs({
    options: {
      platform: { type: "string" },
      ccx: { type: "string" },
      pyc: { type: "boolean", default: false },
      "env-dir": { type: "string" },
    },
  })
  const host = hostPlatform()
  const p = values.platform === undefined ? host : parsePlatform(values.platform)
  if (p === null)
    throw new Error("Tools bundles are built for osx-arm64, osx-64, linux-64 and win-64 only.")
  if (!canBuild(p, host))
    throw new Error(`A ${p} bundle is relocated with ${p}'s own tools: build it on ${p}.`)
  if (values.pyc && p !== host)
    throw new Error("--pyc runs the bundled Python, so it needs a build on the target platform.")
  const layout = toolLayout(p)
  const lock = readFileSync(lockPath(p), "utf8")
  const env = ensureEnv(
    p,
    lock,
    values["env-dir"] === undefined ? undefined : resolve(values["env-dir"]),
  )

  // The prefix ccx comes from, when it is not the lock's env.
  const ccxPrefix = (() => {
    if (values.ccx === undefined) return CCX_BUILDS[p].kind === "pastix" ? PASTIX_CCX_PREFIX : null
    const ccx = resolve(values.ccx)
    const suffix = `/${layout.ccx}`
    if (!ccx.endsWith(suffix))
      throw new Error(`--ccx must be a conda-layout <prefix>${suffix}, got ${ccx}`)
    return ccx.slice(0, -suffix.length)
  })()
  if (ccxPrefix !== null && !existsSync(join(ccxPrefix, layout.ccx)))
    throw new Error(`${join(ccxPrefix, layout.ccx)} is missing: run scripts/build-ccx-pastix.sh.`)
  const ccxBuild = bundledCcxKind(ccxPrefix)
  const planned = CCX_BUILDS[p]
  if (ccxBuild !== planned.kind) {
    log(
      `WARNING: bundling the ${ccxBuild} ccx, but solvers.ts ships the ${planned.kind} ccx on ${p}; ` +
        `verify.ts will fail its solver check`,
    )
  }
  log(`ccx: ${ccxBuild} build (${SOLVERS[ccxBuild].join(", ")})`)

  const sources: Source[] = []
  const conda: Source = {
    prefix: env,
    entries: [
      layout.python,
      layout.gmsh,
      layout.libgmsh,
      ...(ccxPrefix === null ? [layout.ccx] : []),
    ],
    data: pythonFiles(env, layout),
    renamed: crossInstalledPython(env, layout),
  }
  sources.push(conda)
  if (ccxPrefix !== null) sources.push({ prefix: ccxPrefix, entries: [layout.ccx], data: [] })

  const out = bundleDir(p)
  rmSync(out, { recursive: true, force: true })
  const staged = plan(formatOf(p), sources)
  copyPlanned(staged, out)
  copyHelpers(join(REPO, "packages", "mesher-gmsh", "python"), join(out, HELPERS_DIR))
  fixAndCheck(p, out, [layout.ccx, layout.python, layout.gmsh, layout.libgmsh], staged.aliases)
  if (formatOf(p) === "pe") checkNamedDlls(out, env)

  const prefixes = sources.map((s) => s.prefix)
  const records = new Map(prefixes.map((prefix) => [prefix, readCondaRecords(prefix)]))
  // A source-built ccx is covered by one component per part linked into it (ccx-build.ts).
  const built =
    ccxPrefix !== null && ccxBuild === "pastix"
      ? ccxComponents(ccxPrefix, p, REPO, records.get(ccxPrefix) ?? []).map((component) => ({
          origin: { prefix: ccxPrefix, rel: layout.ccx },
          component,
        }))
      : []
  const licenses = writeLicenses(out, attribute(origins(staged.files, prefixes), records, built))
  log(`${licenses.components.length} licensed components in tools/licenses`)

  if (values.pyc) {
    execFileSync(
      join(out, layout.python),
      [
        "-I",
        "-m",
        "compileall",
        "-q",
        "-j",
        "0",
        "--invalidation-mode",
        "unchecked-hash",
        join(out, layout.pythonLib),
        join(out, HELPERS_DIR),
      ],
      { stdio: "inherit", env: {} },
    )
  }

  const files = describeFiles(out)
  const manifest: Manifest = {
    schema: 1,
    platform: p,
    tools: toolPaths(p),
    versions: {
      ccx: built[0]?.component.version ?? lockedVersion(lock, "calculix"),
      gmsh: lockedVersion(lock, "gmsh"),
      python: lockedVersion(lock, "python"),
    },
    source: {
      lock: posix.relative(REPO, lockPath(p).split("\\").join("/")),
      lockSha256: sha256(lock),
      ccx:
        ccxBuild === "pastix"
          ? `scripts/build-ccx-pastix.sh, inputs sha256 ${sha256(readRecord(ccxPrefix ?? "")?.inputs ?? "")}`
          : ccxPrefix === null
            ? "conda"
            : "conda, from --ccx",
    },
    linearSolvers: SOLVERS[ccxBuild],
    systemLibraries: staged.system,
    sizes: {
      envBytes: bytes(env),
      freecadStyleBytes: bytes(env, freecadStyle(p)),
      bundleBytes: files.reduce((sum, f) => sum + f.size, 0),
    },
    files,
  }
  const problems = licenseProblems(manifest, licenses)
  if (problems.length > 0) throw new Error(`Licences incomplete:\n  ${problems.join("\n  ")}`)
  writeFileSync(join(out, MANIFEST), `${JSON.stringify(manifest, null, 1)}\n`)
  log(
    `${out}: ${files.length} files, ${mb(manifest.sizes.bundleBytes)} ` +
      `(locked env ${mb(manifest.sizes.envBytes)}, FreeCAD-style trim ${mb(manifest.sizes.freecadStyleBytes)})`,
  )
  // A binary this platform cannot even parse would have failed above; make sure the tools exist.
  for (const tool of [layout.ccx, layout.python, layout.gmsh]) {
    if (readBinary(readFileSync(join(out, tool))) === null)
      throw new Error(`${tool} is not a binary`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
