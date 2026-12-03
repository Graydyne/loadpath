/*
 * Build the tools bundle the installers ship:
 *
 *   node packaging/src/build.ts [--ccx <prefix>/bin/ccx] [--pyc]
 *
 * 1. Install packaging/env/locks/<platform>.txt into packaging/build/<platform>-env (micromamba,
 *    conda-forge packages only; reused while the lock is unchanged).
 * 2. Stage ccx, gmsh, Python with numpy and the gmsh module, and their native closure, into
 *    packaging/build/<os>-<arch>/tools, plus the mesher's helper scripts.
 * 3. Make every binary relocatable (rpaths, install names), strip local and debug symbols, and
 *    prove the result by re-resolving the closure inside the bundle alone.
 * 4. --pyc: precompile Python bytecode (+15 MB on osx-arm64, about 0.5 s faster per Python
 *    start). Off by default: the mesher runs Python with PYTHONDONTWRITEBYTECODE, so the signed,
 *    read-only bundle is never written to either way.
 * 5. Write tools/manifest.json: tool paths, versions, sizes and the sha256 of every file.
 *
 * --ccx bundles another CalculiX (e.g. the PaStiX build in .tools/ccx-pastix) instead of the
 * lock's: any ccx inside a conda-layout prefix, whose libraries are taken from that prefix.
 */
import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, posix, resolve } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import { readBinary } from "./binary.ts"
import { closure } from "./closure.ts"
import { HELPERS_DIR, isNativeModule, toolLayout } from "./layout.ts"
import { lockPath } from "./lock.ts"
import { MANIFEST, type Manifest, describeFiles, listFiles, sha256 } from "./manifest.ts"
import { type Platform, builderTarget, formatOf, hostPlatform } from "./platform.ts"
import { absoluteRefs, applyFix, planFix } from "./rpath.ts"
import { type Source, copyHelpers, copyPlanned, plan, prefixView, pythonFiles } from "./stage.ts"

const PACKAGING = join(dirname(fileURLToPath(import.meta.url)), "..")
const REPO = join(PACKAGING, "..")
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

const ensureEnv = (p: Platform, lock: string): string => {
  const env = join(BUILD_DIR, `${p}-env`)
  const stamp = join(env, ".loadpath-lock-sha256")
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === sha256(lock)) return env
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
  log(`${binaries.length} binaries stripped, ${fixed} relocated`)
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

const main = () => {
  const { values } = parseArgs({
    options: {
      ccx: { type: "string" },
      pyc: { type: "boolean", default: false },
    },
  })
  // Relocation, stripping and the checks run the target's own tools: build on the target.
  const p = hostPlatform()
  if (p === null)
    throw new Error("Tools bundles are built for osx-arm64, osx-64, linux-64 and win-64 only.")
  const layout = toolLayout(p)
  const lock = readFileSync(lockPath(p), "utf8")
  const env = ensureEnv(p, lock)

  const sources: Source[] = []
  const conda: Source = {
    prefix: env,
    entries: [
      layout.python,
      layout.gmsh,
      layout.libgmsh,
      ...(values.ccx === undefined ? [layout.ccx] : []),
    ],
    data: pythonFiles(env, layout),
  }
  sources.push(conda)
  if (values.ccx !== undefined) {
    const ccx = resolve(values.ccx)
    const suffix = `/${layout.ccx}`
    if (!ccx.endsWith(suffix))
      throw new Error(`--ccx must be a conda-layout <prefix>${suffix}, got ${ccx}`)
    sources.push({ prefix: ccx.slice(0, -suffix.length), entries: [layout.ccx], data: [] })
  }

  const out = bundleDir(p)
  rmSync(out, { recursive: true, force: true })
  const staged = plan(formatOf(p), sources)
  copyPlanned(staged, out)
  copyHelpers(join(REPO, "packages", "mesher-gmsh", "python"), join(out, HELPERS_DIR))
  fixAndCheck(p, out, [layout.ccx, layout.python, layout.gmsh, layout.libgmsh], staged.aliases)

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
    tools: { ccx: layout.ccx, python: layout.python, gmsh: layout.gmsh, gmshHelpers: HELPERS_DIR },
    versions: {
      ccx:
        values.ccx === undefined
          ? lockedVersion(lock, "calculix")
          : `${lockedVersion(lock, "calculix")} from ${values.ccx}`,
      gmsh: lockedVersion(lock, "gmsh"),
      python: lockedVersion(lock, "python"),
    },
    source: {
      lock: posix.relative(REPO, lockPath(p).split("\\").join("/")),
      lockSha256: sha256(lock),
      ccx: values.ccx ?? "conda",
    },
    systemLibraries: staged.system,
    sizes: {
      envBytes: bytes(env),
      freecadStyleBytes: bytes(env, freecadStyle(p)),
      bundleBytes: files.reduce((sum, f) => sum + f.size, 0),
    },
    files,
  }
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
