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
 * 3. --verify: the platform's checks (below), each recorded, none stopping the others.
 *
 * Then it writes packaging/out/<platform>/report.json and exits non-zero when any step or check
 * failed. A check that cannot run here (an Intel build on a Mac without Rosetta, Windows before
 * spec 40) fails and says why: "verified" means it ran.
 *
 * Where each platform can be built: its own machine, or the Intel Mac build on Apple silicon.
 * It is a heavy job: run it as `sh scripts/heavy.sh node packaging/src/release.ts ...`.
 */
import { execFileSync, spawnSync } from "node:child_process"
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { fileURLToPath } from "node:url"
import {
  type MacPlatform,
  type Platform,
  archFlag,
  builderAppDir,
  hostPlatform,
  installerTarget,
  isMac,
  parsePlatform,
} from "./platform.ts"
import { PASTIX_CCX_PREFIX } from "./build.ts"
import { pastixPrefixProblem } from "./ccx-build.ts"
import { CCX_BUILDS } from "./solvers.ts"
import { checkArches } from "./verify-arch.ts"

const PACKAGING = join(dirname(fileURLToPath(import.meta.url)), "..")
const REPO = join(PACKAGING, "..")
const DESKTOP = join(REPO, "apps", "desktop")
/** Every platform's installers, side by side (the Mac feeds merge here). */
export const INSTALLERS_DIR = join(PACKAGING, "out", "installers")
export const reportPath = (p: Platform): string => join(PACKAGING, "out", p, "report.json")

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

const sha256File = (file: string): Promise<string> =>
  new Promise((done, fail) => {
    const hash = createHash("sha256")
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => done(hash.digest("hex")))
      .on("error", fail)
  })

/** The top-level files `dir` gained or changed since `since`: this run's installers and feeds. */
const artefactsSince = async (dir: string, since: number): Promise<Artefact[]> => {
  if (!existsSync(dir)) return []
  const files = readdirSync(dir)
    .toSorted()
    .filter((name) => {
      const s = statSync(join(dir, name))
      return s.isFile() && s.mtimeMs >= since && name !== "builder-debug.yml"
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

/** The mounted DMG's app: the tools solve the samples, the arch is right, the app starts. */
const verifyMac = (p: MacPlatform, host: Platform, signed: boolean): Check[] => {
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
  const dmg = readdirSync(INSTALLERS_DIR).find((f) =>
    f.endsWith(`-${p === "osx-arm64" ? "arm64" : "x64"}.dmg`),
  )
  if (dmg === undefined) return [...checks, { name: "dmg", ok: false, detail: "no DMG was built" }]
  const blocked = runsHere(p, host)
  if (blocked !== null)
    return [
      ...checks,
      { name: "installed tools", ok: false, detail: `not verified: ${blocked}` },
      { name: "launch", ok: false, detail: `not verified: ${blocked}` },
    ]
  const scratch = mkdtempSync(join(tmpdir(), `loadpath-release-${p}-`))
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
    const tools = run("node", [
      join(PACKAGING, "src", "verify.ts"),
      "--skip-hashes",
      "--solve",
      "--tools",
      join(mounted, "Contents", "Resources", "tools"),
    ])
    checks.push({ name: "installed tools", ...tools })
    // The app from the DMG opens its window in smoke mode, writes a screenshot and quits; in a
    // folder of its own, never the person's.
    const shot = join(scratch, "window.png")
    const launch = run(join(mounted, "Contents", "MacOS", "Loadpath"), [], {
      env: {
        ...process.env,
        LOADPATH_SCREENSHOT: shot,
        LOADPATH_USER_DATA: join(scratch, "user"),
        LOADPATH_STUDY_DIR: join(scratch, "studies"),
      },
      timeoutMs: 180_000,
    })
    const drew = existsSync(shot) && statSync(shot).size > 0
    checks.push({
      name: "launch",
      ok: launch.ok && drew,
      detail: drew ? "the window opened and drew" : `no window: ${launch.detail}`,
    })
  } finally {
    spawnSync("hdiutil", ["detach", mount], { stdio: "ignore" })
    rmSync(scratch, { recursive: true, force: true })
  }
  return checks
}

/** The AppImage, extracted: its tools solve the samples. */
const verifyLinux = (): Check[] => {
  const image = readdirSync(INSTALLERS_DIR).find((f) => f.endsWith(".AppImage"))
  if (image === undefined) return [{ name: "appimage", ok: false, detail: "no AppImage was built" }]
  const scratch = mkdtempSync(join(tmpdir(), "loadpath-release-linux-"))
  try {
    const extract = run(join(INSTALLERS_DIR, image), ["--appimage-extract"], { cwd: scratch })
    if (!extract.ok) return [{ name: "appimage", ...extract }]
    const tools = join(scratch, "squashfs-root", "resources", "tools")
    return [
      {
        name: "installed tools",
        ...run("node", [join(PACKAGING, "src", "verify.ts"), "--solve", "--tools", tools]),
      },
    ]
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const verifyChecks = (p: Platform, host: Platform, signed: boolean): Check[] => {
  if (isMac(p)) return verifyMac(p, host, signed)
  if (p === "linux-64") return verifyLinux()
  return [
    {
      name: "windows",
      ok: false,
      detail: "not verified: the Windows checks (spec 40) wait for a Windows PC and signing",
    },
  ]
}

const gitHash = (): string => {
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" })
  const dirty = spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" })
  return `${head.stdout.trim()}${dirty.stdout.trim() === "" ? "" : "-dirty"}`
}

const main = async () => {
  const args = parseReleaseArgs(process.argv.slice(2))
  const host = hostPlatform()
  if (host === null) throw new Error("Installers are built on macOS, Linux x64 or Windows x64.")
  if (installerTarget(host, [archFlag(args.platform)]).platform !== args.platform)
    throw new Error(
      `A ${host} machine cannot build the ${args.platform} installer: build it on ${args.platform}.`,
    )
  const started = Date.now()
  const timings: Record<string, number> = {}
  const checks: Check[] = []
  const timed = <T>(name: string, step: () => T): T => {
    const t0 = Date.now()
    try {
      return step()
    } finally {
      timings[name] = Date.now() - t0
    }
  }
  const step = (name: string, command: string, argv: readonly string[]) => {
    const r = timed(name, () => run(command, argv))
    checks.push({ name, ...r })
    return r.ok
  }
  const pastixMissing =
    CCX_BUILDS[args.platform].kind === "pastix" &&
    pastixPrefixProblem(PASTIX_CCX_PREFIX, args.platform, REPO) !== null
  const built =
    (!pastixMissing ||
      step("pastix ccx", "sh", [
        join(REPO, "scripts", "build-ccx-pastix.sh"),
        "--prefix",
        PASTIX_CCX_PREFIX,
      ])) &&
    step("tools", "node", [join(PACKAGING, "src", "build.ts"), "--platform", args.platform]) &&
    step("installer", "node", [
      join(DESKTOP, "scripts", "dist.ts"),
      ...(args.sign ? ["--release"] : []),
      archFlag(args.platform),
      `-c.directories.output=${INSTALLERS_DIR}`,
    ])
  if (built && args.verify)
    checks.push(...timed("verify", () => verifyChecks(args.platform, host, args.sign)))
  const desktop = JSON.parse(readFileSync(join(DESKTOP, "package.json"), "utf8")) as {
    version: string
  }
  const report: Report = {
    version: desktop.version,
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
