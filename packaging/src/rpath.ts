/*
 * Make every binary in the bundle find its libraries relative to itself, so the bundle runs
 * from wherever it is unpacked (an .app in /Applications, a mounted DMG, an AppImage mount).
 *
 * conda-forge already builds with @loader_path / $ORIGIN, so on a clean lock this usually plans
 * nothing; the value is that a package that regresses fails here, not on a user's machine.
 * FreeCAD-Bundle's fix_macos_lib_paths.py handles the same two cases on macOS: absolute
 * LC_RPATHs and absolute LC_REEXPORT_DYLIBs (both also break codesign).
 */
import { execFileSync } from "node:child_process"
import { posix } from "node:path"
import type { Binary } from "./binary.ts"

export interface Fix {
  readonly rel: string
  /** Arguments for install_name_tool (Mach-O) or patchelf (ELF), before the file path. */
  readonly args: readonly string[]
  readonly tool: "install_name_tool" | "patchelf"
}

const isMacSystem = (p: string) => p.startsWith("/usr/lib/") || p.startsWith("/System/")

/** `@loader_path/../lib`-style path from `rel`'s folder to the prefix's lib folder. */
const relativeLib = (rel: string, anchor: string): string => {
  const up = posix.relative(posix.dirname(rel), "lib")
  return up === "" ? anchor : `${anchor}/${up}`
}

const NO_ALIASES: ReadonlyMap<string, string> = new Map()

/**
 * The edits that make one binary relocatable and load each library by its bundled name
 * (`aliases`: file name as referenced -> file name in the bundle); null when none are needed.
 */
export const planFix = (
  rel: string,
  b: Binary,
  aliases: ReadonlyMap<string, string> = NO_ALIASES,
): Fix | null => {
  if (b.format === "macho") {
    const args: string[] = []
    for (const r of b.rpaths) if (posix.isAbsolute(r)) args.push("-delete_rpath", r)
    const deps = b.deps.map((dep) => {
      if (isMacSystem(dep)) return dep
      const base = posix.basename(dep)
      const name = aliases.get(base) ?? base
      const to = posix.isAbsolute(dep) ? `@rpath/${name}` : `${posix.dirname(dep)}/${name}`
      if (to !== dep) args.push("-change", dep, to)
      return to
    })
    if (b.id !== null && posix.isAbsolute(b.id)) args.push("-id", `@rpath/${posix.basename(b.id)}`)
    const keptRpaths = b.rpaths.filter((r) => !posix.isAbsolute(r))
    if (deps.some((d) => d.startsWith("@rpath/")) && keptRpaths.length === 0) {
      args.push("-add_rpath", relativeLib(rel, "@loader_path"))
    }
    return args.length === 0 ? null : { rel, args, tool: "install_name_tool" }
  }
  if (b.format === "elf") {
    const args: string[] = []
    for (const dep of b.deps) {
      const name = aliases.get(dep)
      if (name !== undefined) args.push("--replace-needed", dep, name)
    }
    if (b.rpaths.some((r) => posix.isAbsolute(r))) {
      const kept = b.rpaths.filter((r) => !posix.isAbsolute(r))
      const rpath = [...new Set([...kept, relativeLib(rel, "$ORIGIN")])].join(":")
      args.push("--set-rpath", rpath)
    }
    return args.length === 0 ? null : { rel, args, tool: "patchelf" }
  }
  // PE has no rpaths (DLLs resolve from the loading file's folder) and conda ships no aliases.
  return null
}

/** Apply a fix in place; on macOS re-sign ad hoc, since editing load commands breaks the seal. */
export const applyFix = (root: string, fix: Fix): void => {
  const file = posix.join(root, fix.rel)
  execFileSync(fix.tool, [...fix.args, file], { stdio: ["ignore", "ignore", "pipe"] })
  if (fix.tool === "install_name_tool") {
    execFileSync("codesign", ["--force", "--sign", "-", file], {
      stdio: ["ignore", "ignore", "pipe"],
    })
  }
}

/** Absolute references left in a binary: each one ties the bundle to the build machine. */
export const absoluteRefs = (b: Binary): string[] => {
  if (b.format === "macho") {
    return [...b.rpaths, ...b.deps, ...(b.id === null ? [] : [b.id])].filter(
      (p) => posix.isAbsolute(p) && !isMacSystem(p),
    )
  }
  if (b.format === "elf") return b.rpaths.filter((r) => posix.isAbsolute(r))
  return []
}
