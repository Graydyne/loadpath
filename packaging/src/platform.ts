import { arch } from "node:process"
import { type OsName, currentOsName } from "./os.ts"

/** The conda platforms Loadpath ships tools for. */
export const PLATFORMS = ["osx-arm64", "osx-64", "linux-64", "win-64"] as const
export type Platform = (typeof PLATFORMS)[number]

/**
 * The oldest macOS the bundled tools run on: the locks are solved for it (CONDA_OVERRIDE_OSX), the
 * PaStiX build targets it (MACOSX_DEPLOYMENT_TARGET), and build.ts refuses a Mach-O that needs a
 * newer one.
 */
export const MACOS_MINIMUM = "11.0"

export const parsePlatform = (raw: string): Platform | null =>
  (PLATFORMS as readonly string[]).includes(raw) ? (raw as Platform) : null

export const hostPlatform = (os: OsName = currentOsName()): Platform | null => {
  if (os === "darwin") return arch === "arm64" ? "osx-arm64" : "osx-64"
  if (os === "linux" && arch === "x64") return "linux-64"
  if (os === "win32" && arch === "x64") return "win-64"
  return null
}

export type BinaryFormat = "macho" | "elf" | "pe"

export const formatOf = (p: Platform): BinaryFormat =>
  p.startsWith("osx") ? "macho" : p.startsWith("linux") ? "elf" : "pe"

/**
 * electron-builder's `${os}-${arch}` for a platform: the staged tools live in
 * packaging/build/<this>/tools so the builder config can pick them with its macros.
 */
export const builderTarget = (p: Platform): string =>
  ({
    "osx-arm64": "mac-arm64",
    "osx-64": "mac-x64",
    "linux-64": "linux-x64",
    "win-64": "win-x64",
  })[p]

/** electron-builder's command-line platform, targets and arch for a platform's installer. */
export const builderArgs = (p: Platform): readonly string[] =>
  ({
    "osx-arm64": ["--mac", "dmg", "zip", "--arm64"],
    "osx-64": ["--mac", "dmg", "zip", "--x64"],
    "linux-64": ["--linux", "AppImage", "deb", "--x64"],
    // The installer, and the same app as one .exe that runs without installing. A per-user NSIS
    // install goes into %LOCALAPPDATA%\Programs\<package name>, and the workspace's name,
    // @loadpath/desktop, would make that "@loadpathdesktop". (Only here: on macOS the name also
    // names the updater's cache, which must not move.)
    "win-64": ["--win", "nsis", "portable", "--x64", `-c.extraMetadata.name=${WINDOWS_PACKAGE}`],
  })[p]

/** The Windows install's folder name, %LOCALAPPDATA%\Programs\loadpath (builderArgs). */
export const WINDOWS_PACKAGE = "loadpath"

/** electron-builder's unpacked app folder for a platform: x64, its default arch, has no suffix. */
export const builderAppDir = (p: Platform): string =>
  ({
    "osx-arm64": "mac-arm64",
    "osx-64": "mac",
    "linux-64": "linux-unpacked",
    "win-64": "win-unpacked",
  })[p]

const ARCH_FLAGS = ["--x64", "--arm64", "--ia32", "--armv7l", "--universal"] as const
type ArchFlag = (typeof ARCH_FLAGS)[number]
const isArchFlag = (arg: string): arg is ArchFlag => (ARCH_FLAGS as readonly string[]).includes(arg)

/** The platform each arch flag builds on a host of the same OS. */
const ARCH_TARGETS: Readonly<Record<Platform, Partial<Record<ArchFlag, Platform>>>> = {
  "osx-arm64": { "--arm64": "osx-arm64", "--x64": "osx-64" },
  "osx-64": { "--arm64": "osx-arm64", "--x64": "osx-64" },
  "linux-64": { "--x64": "linux-64" },
  "win-64": { "--x64": "win-64" },
}

/** Where each platform's installer can be packaged: the machines its packaging tools run on. */
const PACKAGED_ON: {
  readonly [P in Platform]: { readonly hosts: readonly Platform[]; readonly where: string }
} = {
  "osx-arm64": { hosts: ["osx-arm64", "osx-64"], where: "macOS" },
  "osx-64": { hosts: ["osx-arm64", "osx-64"], where: "macOS" },
  "linux-64": { hosts: ["linux-64"], where: "Linux x64 (packaging/src/container.ts)" },
  // NSIS runs natively on Linux, and Wine makes its uninstaller there. electron-builder's
  // makensis for macOS is x86-64 only, so an Apple-silicon Mac without Rosetta cannot run it.
  "win-64": {
    hosts: ["win-64", "linux-64"],
    where: "Windows x64 or Linux x64 with Wine (packaging/src/container.ts)",
  },
}

/** Whether a `host` machine can package `target`'s installer. */
export const canPackage = (target: Platform, host: Platform): boolean =>
  PACKAGED_ON[target].hosts.includes(host)

const PLATFORM_FLAG = "--platform="

/**
 * The installer one dist run makes: this machine's platform, the one `--platform=<p>` names, or
 * on a Mac the arch its flag names (`--x64` on Apple silicon builds the Intel installer), and the
 * other builder arguments. builderArgs adds the arch back, so the flag never reaches
 * electron-builder twice.
 */
export const installerTarget = (
  host: Platform,
  argv: readonly string[],
): { readonly platform: Platform; readonly rest: readonly string[] } => {
  const named = argv.filter((a) => a.startsWith(PLATFORM_FLAG))
  const flags = [...new Set(argv.filter(isArchFlag))]
  const rest = argv.filter((a) => !isArchFlag(a) && !a.startsWith(PLATFORM_FLAG))
  if (named.length > 0) {
    if (named.length > 1 || flags.length > 0)
      throw new Error("Name the installer with either --platform=<p> or an arch flag, once.")
    const raw = named[0]?.slice(PLATFORM_FLAG.length) ?? ""
    const platform = parsePlatform(raw)
    if (platform === null)
      throw new Error(`--platform takes one of ${PLATFORMS.join(", ")}, not "${raw}".`)
    if (!canPackage(platform, host))
      throw new Error(
        `A ${host} machine cannot package the ${platform} installer: package it on ${PACKAGED_ON[platform].where}.`,
      )
    return { platform, rest }
  }
  const [flag, ...others] = flags
  if (flag === undefined) return { platform: host, rest }
  if (others.length > 0)
    throw new Error(`Build one arch at a time (got ${flags.join(" ")}): one installer per arch.`)
  if (flag === "--universal")
    throw new Error(
      "Loadpath ships no universal app: build --arm64 and --x64 (packaging/MACOS.md).",
    )
  const platform = ARCH_TARGETS[host][flag]
  if (platform === undefined) throw new Error(`A ${host} machine cannot build ${flag} installers.`)
  return { platform, rest }
}

export type MacPlatform = Extract<Platform, "osx-arm64" | "osx-64">

export const isMac = (p: Platform): p is MacPlatform => p === "osx-arm64" || p === "osx-64"
