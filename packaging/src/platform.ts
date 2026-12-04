import { arch } from "node:process"
import { type OsName, currentOsName } from "./os.ts"

/** The conda platforms Loadpath ships tools for. */
export const PLATFORMS = ["osx-arm64", "osx-64", "linux-64", "win-64"] as const
export type Platform = (typeof PLATFORMS)[number]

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
