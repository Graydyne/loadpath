/*
 * Build one platform's installer and check it, on demand (no CI runs on its own):
 *
 *   node packaging/src/release.ts --platform osx-arm64|osx-64|win-64|linux-64 [--sign] [--verify]
 *
 * 0. pastix ccx: where solvers.ts ships the PaStiX ccx and the build in .tools/ccx-pastix is
 *    missing or stale, scripts/build-ccx-pastix.sh (on that platform only).
 * 1. tools: node packaging/src/build.ts --platform <p> (stage, relocate and hash the tools).
 * 2. installer: apps/desktop/scripts/dist.ts for that arch (--sign: dist:release, which signs with
 *    the named Developer ID and notarises, packaging/MACOS.md), into packaging/out/installers/.
 *    Both Mac arches share that folder, so the second one's build merges latest-mac.yml.
 * 3. --verify: the platform's checks (below), each recorded, none stopping the others. macOS: the
 *    DMG's app solves the samples, its command passes smoke.ts, it opens its window and lets an
 *    agent in (open-app.ts). Linux: the AppImage's command passes smoke.ts. Windows, under Wine:
 *    the bundled ccx.exe solves the solver probe, gmsh.exe and Python start, a silent install,
 *    smoke.ts through loadpath.cmd, a silent uninstall (on Windows itself, smoke.ts on the
 *    unpacked app).
 *
 * Then it writes packaging/out/<platform>/report.json and exits non-zero when any step or check
 * failed. A check that cannot run here (an Intel build on a Mac without Rosetta, Windows checks
 * without Wine) fails and says why: "verified" means it ran.
 *
 * Where each platform can be built: macOS on a Mac (either arch), Linux and Windows on Linux x64
 * (canPackage in platform.ts; from a Mac, container.ts runs this in an x86-64 Linux container).
 * It is a heavy job: run it as `sh scripts/heavy.sh node packaging/src/release.ts ...`.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import {
  type MacPlatform,
  type Platform,
  builderAppDir,
  hostPlatform,
  installerTarget,
  isMac,
  parsePlatform,
} from "./platform.ts"
import { freePort, testCopy } from "./isolated-cli.ts"
import { openApp } from "./open-app.ts"
import { PASTIX_CCX_PREFIX } from "./build.ts"
import { pastixPrefixProblem } from "./ccx-build.ts"
import { CCX_BUILDS } from "./solvers.ts"
import { checkArches } from "./verify-arch.ts"
import { SHA256SUMS, sha256File, writeChecksums } from "./checksums.ts"
import {
  type PackageReader,
  dirReader,
  noticesDetail,
  packageNoticeProblems,
} from "./package-notices.ts"
import { withTempDir, withTempDirSync } from "@loadpath/temp"

const PACKAGING = join(dirname(fileURLToPath(import.meta.url)), "..")
const REPO = join(PACKAGING, "..")
const DESKTOP = join(REPO, "apps", "desktop")
/** Every platform's installers, side by side (the Mac feeds merge here). */
export const INSTALLERS_DIR = join(PACKAGING, "out", "installers")
/** The commit container.ts read on the host, for a build from a copy without .git. */
export const GIT_HASH_ENV = "LOADPATH_RELEASE_GIT_HASH"
export const reportPath = (p: Platform): string => join(PACKAGING, "out", p, "report.json")
/** The version being released: apps/desktop/package.json's. */
export const desktopVersion = (): string =>
  (JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8")) as { version: string }).version

export interface ReleaseArgs {
  readonly platform: Platform
  readonly sign: boolean
  readonly verify: boolean
}

export const parseReleaseArgs = (argv: readonly string[]): ReleaseArgs => {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      platform: { type: "string" },
      sign: { type: "boolean", default: false },
      verify: { type: "boolean", default: false },
    },
  })
  const platform = parsePlatform(values.platform ?? "")
  if (platform === null)
    throw new Error(
      "Usage: release.ts --platform osx-arm64|osx-64|win-64|linux-64 [--sign] [--verify]",
    )
  if (values.sign && !isMac(platform))
    throw new Error(`--sign signs macOS builds only; ${platform} signing is not set up (spec 40).`)
  return { platform, sign: values.sign, verify: values.verify }
}

export interface Check {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
}

export interface Artefact {
  readonly file: string
  readonly sha256: string
  readonly bytes: number
}

/** packaging/out/<platform>/report.json. */
export interface Report {
  readonly version: string
  readonly gitHash: string
  readonly platform: Platform
  readonly signed: boolean
  readonly artefacts: readonly Artefact[]
  readonly checks: readonly Check[]
  /** Milliseconds per step and check, by name. */
  readonly timings: Readonly<Record<string, number>>
}

/** Write the report; the command's exit code: non-zero when anything failed. */
export const finish = (report: Report, file: string): number => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`)
  return report.checks.every((c) => c.ok) ? 0 : 1
}

/** The top-level files `dir` gained or changed since `since`: this run's installers and feeds. */
const artefactsSince = async (dir: string, since: number): Promise<Artefact[]> => {
  if (!existsSync(dir)) return []
  const files = readdirSync(dir)
    .toSorted()
    .filter((name) => {
      const s = statSync(join(dir, name))
      return s.isFile() && s.mtimeMs >= since && name !== "builder-debug.yml" && name !== SHA256SUMS
    })
  return Promise.all(
    files.map(async (file) => ({
      file,
      sha256: await sha256File(join(dir, file)),
      bytes: statSync(join(dir, file)).size,
    })),
  )
}

/** Run a command; ok with its last lines, or not ok with them. Output goes to this terminal too. */
const run = (
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): { ok: boolean; detail: string } => {
  const r = spawnSync(command, args, {
    cwd: options.cwd ?? REPO,
    env: options.env ?? process.env,
    encoding: "utf8",
    timeout: options.timeoutMs,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  })
  const out = `${r.stdout}${r.stderr}`
  process.stderr.write(out)
  const tail = out.trim().split("\n").slice(-3).join(" | ")
  if (r.error !== undefined) return { ok: false, detail: r.error.message }
  return { ok: r.status === 0, detail: r.status === 0 ? tail : `exit ${String(r.status)}: ${tail}` }
}

/** Whether this machine runs `p`'s binaries: its own, or Intel ones through Rosetta 2. */
const runsHere = (p: Platform, host: Platform): string | null => {
  if (p === host) return null
  if (p === "osx-64" && host === "osx-arm64")
    return spawnSync("arch", ["-x86_64", "/bin/ls", "/"], { stdio: "ignore" }).status === 0
      ? null
      : "Rosetta 2 is not installed (softwareupdate --install-rosetta), so Intel code cannot run here"
  return `${p} binaries do not run on ${host}`
}

/** The licence files and source offer in one package (package-notices.ts). */
const noticesCheck = (name: string, p: Platform, read: PackageReader): Check => {
  const problems = packageNoticeProblems(p, read)
  return { name, ok: problems.length === 0, detail: noticesDetail(problems) }
}

/** A reader over a zip's app, by `unzip -p`: the Mac zip holds Loadpath.app at its top. */
const zipReader =
  (zip: string, resources: string): PackageReader =>
  (fromResources) => {
    const r = spawnSync("unzip", ["-p", zip, `${resources}/${fromResources}`], {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    })
    return r.status === 0 ? r.stdout : null
  }

/** The folder under `root` that holds an app's resources/licenses (an installed or unpacked app). */
const resourcesUnder = (root: string, depth = 4): string | null => {
  if (existsSync(join(root, "resources", "licenses"))) return join(root, "resources")
  if (depth === 0 || !existsSync(root) || !statSync(root).isDirectory()) return null
  for (const name of readdirSync(root)) {
    const found = resourcesUnder(join(root, name), depth - 1)
    if (found !== null) return found
  }
  return null
}

/** Unpack a package into a scratch folder and check the app inside. */
const unpackedNoticesCheck = (
  name: string,
  p: Platform,
  unpack: (into: string) => { ok: boolean; detail: string },
): Check =>
  withTempDirSync(`loadpath-notices-${p}-`, (scratch): Check => {
    const r = unpack(scratch)
    if (!r.ok) return { name, ok: false, detail: `not verified: ${r.detail}` }
    const resources = resourcesUnder(scratch)
    return resources === null
      ? { name, ok: false, detail: "no app with a resources/licenses folder inside" }
      : noticesCheck(name, p, dirReader(resources))
  })

/** The Debian package's app, unpacked by dpkg-deb. */
const debNoticesCheck = (deb: string): Check =>
  unpackedNoticesCheck("licences deb", "linux-64", (into) => run("dpkg-deb", ["-x", deb, into]))

/** The Windows portable exe: a 7-Zip payload holding the app's own 7z archive. */
const portableNoticesCheck = (exe: string): Check =>
  unpackedNoticesCheck("licences portable", "win-64", (into) => {
    const outer = run("7z", ["x", "-y", `-o${join(into, "outer")}`, exe])
    if (!outer.ok) return outer
    const inner = readdirSync(join(into, "outer"), { recursive: true, encoding: "utf8" }).find(
      (f) => f.endsWith("app-64.7z"),
    )
    return inner === undefined
      ? { ok: true, detail: "" }
      : run("7z", ["x", "-y", `-o${join(into, "app")}`, join(into, "outer", inner)])
  })

/** smoke.ts against an installed app's command; its own report beside the release's. */
const smokeCheck = (
  name: string,
  p: Platform,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): Check => ({
  name,
  ...run(
    "node",
    [
      join(PACKAGING, "src", "smoke.ts"),
      "--platform",
      p,
      "--report",
      join(PACKAGING, "out", p, `${name.replaceAll(" ", "-")}.json`),
      ...args,
    ],
    { timeoutMs: 7_200_000, env },
  ),
})

/** The mounted DMG's app: the tools solve the samples, the arch is right, the app starts. */
const verifyMac = async (p: MacPlatform, host: Platform, signed: boolean): Promise<Check[]> => {
  const checks: Check[] = []
  const app = join(INSTALLERS_DIR, builderAppDir(p), "Loadpath.app")
  const arches = checkArches(app, p)
  checks.push({
    name: "arch",
    ok: arches.machO > 0 && arches.problems.length === 0,
    detail:
      arches.problems.length === 0
        ? `${arches.machO} Mach-O files, all ${p}`
        : arches.problems.slice(0, 5).join("; "),
  })
  if (signed) {
    const r = run("codesign", ["--verify", "--deep", "--strict", app])
    checks.push({ name: "signature", ...r })
  }
  const zip = readdirSync(INSTALLERS_DIR).find((f) =>
    f.endsWith(`-${p === "osx-arm64" ? "arm64" : "x64"}.zip`),
  )
  checks.push(
    zip === undefined
      ? { name: "licences zip", ok: false, detail: "no zip was built" }
      : noticesCheck(
          "licences zip",
          p,
          zipReader(join(INSTALLERS_DIR, zip), "Loadpath.app/Contents/Resources"),
        ),
  )
  const dmg = readdirSync(INSTALLERS_DIR).find((f) =>
    f.endsWith(`-${p === "osx-arm64" ? "arm64" : "x64"}.dmg`),
  )
  if (dmg === undefined) return [...checks, { name: "dmg", ok: false, detail: "no DMG was built" }]
  const blocked = runsHere(p, host)
  if (blocked !== null)
    return [
      ...checks,
      { name: "installed tools", ok: false, detail: `not verified: ${blocked}` },
      { name: "window", ok: false, detail: `not verified: ${blocked}` },
      { name: "agent server", ok: false, detail: `not verified: ${blocked}` },
    ]
  await withTempDir(`loadpath-release-${p}-`, async (scratch) => {
    const mount = join(scratch, "mount")
    mkdirSync(mount)
    execFileSync("hdiutil", [
      "attach",
      "-nobrowse",
      "-readonly",
      "-mountpoint",
      mount,
      join(INSTALLERS_DIR, dmg),
    ])
    try {
      const mounted = join(mount, "Loadpath.app")
      checks.push(
        noticesCheck("licences dmg", p, dirReader(join(mounted, "Contents", "Resources"))),
      )
      const tools = run("node", [
        join(PACKAGING, "src", "verify.ts"),
        "--skip-hashes",
        "--solve",
        "--tools",
        join(mounted, "Contents", "Resources", "tools"),
      ])
      checks.push({ name: "installed tools", ...tools })
      // The app's own command: report, MCP, cancellation, leftovers, paths with accents.
      checks.push(
        smokeCheck("smoke dmg", p, [
          "--cli",
          join(mounted, "Contents", "Resources", "cli", "loadpath"),
        ]),
      )
      // The app from the DMG, in a home of its own: starting, an installed app repairs the
      // agents' configs it finds there.
      checks.push(
        ...(await withTempDir("loadpath-app-", async (root) => {
          const file = join(mounted, "Contents", "MacOS", "Loadpath")
          return openApp(testCopy(file, root, await freePort(), process.env), {
            timeoutMs: 180_000,
          })
        })),
      )
    } finally {
      spawnSync("hdiutil", ["detach", mount], { stdio: "ignore" })
    }
  })
  return checks
}

/**
 * The AppImage, extracted: its tools match their manifest and licences and run with an empty
 * environment, and its own command passes smoke.ts, which solves the samples to their pins. (The
 * .deb is installed and tested on a clean Debian by container.ts test-deb.)
 */
const verifyLinux = (): Check[] => {
  const image = readdirSync(INSTALLERS_DIR).find((f) => f.endsWith(".AppImage"))
  if (image === undefined) return [{ name: "appimage", ok: false, detail: "no AppImage was built" }]
  return withTempDirSync("loadpath-release-linux-", (scratch): Check[] => {
    const extract = run(join(INSTALLERS_DIR, image), ["--appimage-extract"], { cwd: scratch })
    if (!extract.ok) return [{ name: "appimage", ...extract }]
    const resources = join(scratch, "squashfs-root", "resources")
    const deb = readdirSync(INSTALLERS_DIR).find((f) => f.endsWith(".deb"))
    return [
      noticesCheck("licences appimage", "linux-64", dirReader(resources)),
      deb === undefined
        ? { name: "licences deb", ok: false, detail: "no .deb was built" }
        : debNoticesCheck(join(INSTALLERS_DIR, deb)),
      {
        name: "installed tools",
        ...run("node", [join(PACKAGING, "src", "verify.ts"), "--tools", join(resources, "tools")]),
      },
      smokeCheck("smoke appimage", "linux-64", ["--cli", join(resources, "cli", "loadpath")]),
    ]
  })
}

const NO_WINE: Check = {
  name: "windows",
  ok: false,
  detail:
    "not verified: no Wine here (build win-64 in the Linux container, packaging/src/container.ts)",
}

/** The Windows tools under Wine: ccx solves the probe deck with each solver it has, gmsh and Python start. */
const windowsToolChecks = (tools: string, env: NodeJS.ProcessEnv): Check[] => {
  const probe = run(
    "bash",
    [join(REPO, "scripts", "ccx-solver-probe.sh"), join(tools, "Library", "bin", "ccx.exe")],
    {
      env: { ...env, CCX_RUNNER: "wine" },
      timeoutMs: 1_200_000,
    },
  )
  const solvers = probe.detail
  const gmsh = run("wine", [join(tools, "Library", "bin", "gmsh.exe"), "--version"], { env })
  const python = run(
    "wine",
    [
      join(tools, "python.exe"),
      "-I",
      "-c",
      "import numpy, gmsh; print(gmsh.__version__, numpy.__version__)",
    ],
    { env, timeoutMs: 600_000 },
  )
  return [
    {
      name: "ccx.exe solves",
      // SPOOLES and the iterative solver; no PaStiX on Windows (solvers.ts).
      ok:
        /SPOOLES ok/.test(solvers) &&
        /PASTIX missing/.test(solvers) &&
        /ITERATIVE SCALING ok/.test(solvers),
      detail: solvers,
    },
    { name: "gmsh.exe", ...gmsh },
    { name: "python.exe", ...python },
  ]
}

/**
 * The Windows build under Wine (emulated Windows on Linux, never proof that Windows runs it): the
 * bundle's licences and solvers, its tools run, a silent install, smoke.ts through the installed
 * loadpath.cmd (or the unpacked app's, when nothing installed), and a silent uninstall.
 * packaging/PLATFORMS.md lists what still needs a real PC.
 */
const verifyWindows = (): Check[] => {
  if (spawnSync("wine", ["--version"], { stdio: "ignore" }).status !== 0) return [NO_WINE]
  const setup = readdirSync(INSTALLERS_DIR).find((f) => /-Setup-.*\.exe$/.test(f))
  if (setup === undefined) return [{ name: "nsis", ok: false, detail: "no installer was built" }]
  const tools = join(INSTALLERS_DIR, builderAppDir("win-64"), "resources", "tools")
  const portable = readdirSync(INSTALLERS_DIR).find((f) => f.endsWith("-portable.exe"))
  const checks: Check[] = [
    {
      name: "bundled tools",
      ...run("node", [join(PACKAGING, "src", "verify.ts"), "--static", "--tools", tools]),
    },
    portable === undefined
      ? { name: "licences portable", ok: false, detail: "no portable exe was built" }
      : portableNoticesCheck(join(INSTALLERS_DIR, portable)),
  ]
  return withTempDirSync("loadpath-release-win-", (scratch): Check[] => {
    const env = { ...process.env, WINEPREFIX: join(scratch, "wine"), WINEDEBUG: "-all" }
    const boot = run("wineboot", ["--init"], { env, timeoutMs: 1_200_000 })
    if (!boot.ok) return [...checks, { name: "wine", ...boot }]
    checks.push(...windowsToolChecks(tools, env))
    const install = run("wine", [join(INSTALLERS_DIR, setup), "/S"], { env, timeoutMs: 1_200_000 })
    // The installer returns before its children finish: wait for every Wine process to end.
    run("wineserver", ["-w"], { env, timeoutMs: 600_000 })
    const programs = join(env.WINEPREFIX, "drive_c", "users")
    const installed = readdirSync(programs)
      .map((user) => join(programs, user, "AppData", "Local", "Programs"))
      .filter((dir) => existsSync(dir))
      .flatMap((dir) => readdirSync(dir).map((app) => join(dir, app)))
      .find((app) => existsSync(join(app, "resources", "cli", "loadpath.cmd")))
    checks.push({
      name: "install",
      ok: install.ok && installed !== undefined,
      detail: installed === undefined ? `nothing installed: ${install.detail}` : installed,
    })
    checks.push(
      installed === undefined
        ? { name: "licences installed", ok: false, detail: "not verified: nothing installed" }
        : noticesCheck("licences installed", "win-64", dirReader(join(installed, "resources"))),
    )
    // Without an install, the app the installer packs (win-unpacked, the same files) is tested.
    if (installed === undefined)
      return [
        ...checks,
        smokeCheck(
          "smoke wine unpacked",
          "win-64",
          [
            "--wine",
            "--cli",
            join(INSTALLERS_DIR, builderAppDir("win-64"), "resources", "cli", "loadpath.cmd"),
          ],
          env,
        ),
      ]
    checks.push(
      smokeCheck(
        "smoke wine",
        "win-64",
        ["--wine", "--cli", join(installed, "resources", "cli", "loadpath.cmd")],
        env,
      ),
    )
    const uninstaller = readdirSync(installed).find((f) => /^Uninstall .*\.exe$/.test(f))
    const removed =
      uninstaller === undefined
        ? { ok: false, detail: "no uninstaller" }
        : run("wine", [join(installed, uninstaller), "/S"], { env, timeoutMs: 600_000 })
    // An NSIS uninstaller reruns itself from a temporary copy: wait for that one too.
    run("wineserver", ["-w"], { env, timeoutMs: 600_000 })
    checks.push({
      name: "uninstall",
      ok: removed.ok && !existsSync(join(installed, "Loadpath.exe")),
      detail: existsSync(join(installed, "Loadpath.exe"))
        ? `Loadpath.exe is still there: ${removed.detail}`
        : `${installed} removed`,
    })
    return checks
  })
}

/** On Windows itself: the unpacked app's tools solve the samples, and its command passes smoke.ts. */
const verifyWindowsNative = (): Check[] => {
  const resources = join(INSTALLERS_DIR, builderAppDir("win-64"), "resources")
  return [
    noticesCheck("licences unpacked", "win-64", dirReader(resources)),
    {
      name: "installed tools",
      ...run("node", [
        join(PACKAGING, "src", "verify.ts"),
        "--solve",
        "--tools",
        join(resources, "tools"),
      ]),
    },
    smokeCheck("smoke windows", "win-64", ["--cli", join(resources, "cli", "loadpath.cmd")]),
  ]
}

const verifyChecks = async (p: Platform, host: Platform, signed: boolean): Promise<Check[]> => {
  if (isMac(p)) return verifyMac(p, host, signed)
  if (p === "linux-64") return verifyLinux()
  return host === "win-64" ? verifyWindowsNative() : verifyWindows()
}

/**
 * The commit built, "-dirty" when the tree had changes. The release container builds from a copy
 * of the checkout without its .git, so container.ts passes the hash it read on the host.
 */
const gitHash = (): string => {
  const given = process.env[GIT_HASH_ENV]
  if (given !== undefined && given !== "") return given
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" })
  const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" })
  return `${head.stdout.trim()}${dirty.stdout.trim() === "" ? "" : "-dirty"}`
}

const main = async () => {
  const args = parseReleaseArgs(process.argv.slice(2))
  const host = hostPlatform()
  if (host === null) throw new Error("Installers are built on macOS, Linux x64 or Windows x64.")
  // Throws, naming where to build it, when this machine cannot package the platform's installer.
  installerTarget(host, [`--platform=${args.platform}`])
  const started = Date.now()
  const timings: Record<string, number> = {}
  const checks: Check[] = []
  const timed = async <T>(name: string, step: () => T | Promise<T>): Promise<T> => {
    const t0 = Date.now()
    try {
      return await step()
    } finally {
      timings[name] = Date.now() - t0
    }
  }
  const step = async (name: string, command: string, argv: readonly string[]) => {
    const r = await timed(name, () => run(command, argv))
    checks.push({ name, ...r })
    return r.ok
  }
  const pastixMissing =
    CCX_BUILDS[args.platform].kind === "pastix" &&
    pastixPrefixProblem(PASTIX_CCX_PREFIX, args.platform, REPO) !== null
  const built =
    (!pastixMissing ||
      (await step("pastix ccx", "bash", [
        join(REPO, "scripts", "build-ccx-pastix.sh"),
        "--prefix",
        PASTIX_CCX_PREFIX,
      ]))) &&
    (await step("tools", "node", [
      join(PACKAGING, "src", "build.ts"),
      "--platform",
      args.platform,
    ])) &&
    (await step("installer", "node", [
      join(DESKTOP, "scripts", "dist.ts"),
      ...(args.sign ? ["--release"] : []),
      `--platform=${args.platform}`,
      `-c.directories.output=${INSTALLERS_DIR}`,
    ]))
  if (built && args.verify)
    checks.push(...(await timed("verify", () => verifyChecks(args.platform, host, args.sign))))
  const version = desktopVersion()
  // SHA256SUMS over every installer and feed in the folder, this run's and earlier platforms'.
  if (built) {
    const summed = await writeChecksums(INSTALLERS_DIR, version)
    checks.push({
      name: "checksums",
      ok: summed.length > 0,
      detail: `${SHA256SUMS}: ${summed.length} files`,
    })
  }
  const report: Report = {
    version,
    gitHash: gitHash(),
    platform: args.platform,
    signed: args.sign && built,
    artefacts: await artefactsSince(INSTALLERS_DIR, started),
    checks,
    timings,
  }
  const file = reportPath(args.platform)
  process.exitCode = finish(report, file)
  for (const c of checks)
    console.warn(`${c.ok ? "pass" : "FAIL"}  ${c.name.padEnd(16)} ${c.detail}`)
  console.warn(`report: ${file}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
