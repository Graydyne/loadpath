/*
 * The native dependency closure of a set of entry files inside a conda prefix: every library the
 * entries load, transitively, resolved the way the platform's loader would. All paths are
 * prefix-relative POSIX paths. Pure: file access comes in through `PrefixView`.
 */
import { posix } from "node:path"
import type { Binary } from "./binary.ts"
import type { BinaryFormat } from "./platform.ts"

export interface PrefixView {
  /** Absolute path of the prefix, to recognise absolute references into it. */
  readonly root: string
  /** `rel` as it exists in the prefix (case-insensitive for PE), else null. */
  readonly find: (rel: string) => string | null
  /** The prefix-relative file `rel` points to, after symlinks. */
  readonly real: (rel: string) => string
  /** The parsed binary at `rel`, or null when it is not one. */
  readonly inspect: (rel: string) => Binary | null
}

export interface Closure {
  /**
   * Prefix-relative real files (symlinks followed): the entries and every library they load,
   * each with the file names it is loaded by. conda links libblas, libcblas and liblapack to
   * one OpenBLAS file; that file then has three names.
   */
  readonly files: ReadonlyMap<string, ReadonlySet<string>>
  /** Libraries left to the operating system, with one file that loads each. */
  readonly system: ReadonlyMap<string, string>
  /** References that resolve nowhere: a non-empty list means the bundle would not run. */
  readonly missing: readonly { readonly from: string; readonly dep: string }[]
}

/**
 * Libraries every Linux desktop has; anything else must be bundled. The glibc names are every
 * library Ubuntu 22.04's libc6 package installs (`dpkg -L libc6`, glibc 2.35, the oldest glibc
 * the installers target), so a glibc library is never mistaken for a missing one.
 */
export const LINUX_SYSTEM_LIBS: ReadonlySet<string> = new Set([
  "ld-linux-x86-64.so.2",
  "ld-linux-aarch64.so.1",
  "libBrokenLocale.so.1",
  "libanl.so.1",
  "libc.so.6",
  "libc_malloc_debug.so.0",
  "libdl.so.2",
  "libm.so.6",
  "libmvec.so.1",
  "libnsl.so.1",
  "libnss_compat.so.2",
  "libnss_dns.so.2",
  "libnss_files.so.2",
  "libnss_hesiod.so.2",
  "libpthread.so.0",
  "libresolv.so.2",
  "librt.so.1",
  "libthread_db.so.1",
  "libutil.so.1",
  // OpenGL and X11 come from the system driver stack, never from the bundle.
  "libGL.so.1",
  "libGLU.so.1",
  "libX11.so.6",
  "libXext.so.6",
  "libXrender.so.1",
  "libXfixes.so.3",
  "libXcursor.so.1",
  "libXinerama.so.1",
  "libXft.so.2",
])

/** conda's MinGW runtime folder on Windows. */
export const MINGW_BIN = "Library/mingw-w64/bin"

/** Windows DLLs that ship with the OS (lower case); api-ms-win-* and ext-ms-* match by prefix. */
export const WINDOWS_SYSTEM_DLLS: ReadonlySet<string> = new Set(
  [
    "kernel32",
    "user32",
    "gdi32",
    "advapi32",
    "shell32",
    "ole32",
    "oleaut32",
    "ws2_32",
    "dnsapi",
    "secur32",
    "propsys",
    "opengl32",
    "glu32",
    "comdlg32",
    "comctl32",
    "bcrypt",
    "crypt32",
    "dbghelp",
    "iphlpapi",
    "ncrypt",
    "ntdll",
    "rpcrt4",
    "setupapi",
    "shlwapi",
    "userenv",
    "version",
    "winmm",
    "winspool.drv",
    "imm32",
    "dwmapi",
    "uxtheme",
    "msvcrt",
    "ucrtbase",
    "psapi",
    "wsock32",
    "netapi32",
    "mpr",
    "cfgmgr32",
    "powrprof",
    "shcore",
    "wldap32",
    "normaliz",
    "dwrite",
    "d2d1",
    "d3d11",
    "dxgi",
    "hid",
    "mswsock",
    "pdh",
    "bcryptprimitives",
    "kernelbase",
    "msimg32",
    "usp10",
    "gdiplus",
    "wtsapi32",
    "authz",
    "wintrust",
    "imagehlp",
    "cabinet",
    "msi",
  ].map((n) => (n.includes(".") ? n : `${n}.dll`)),
)

const isWindowsSystem = (dep: string) => {
  const lower = dep.toLowerCase()
  return (
    lower.startsWith("api-ms-win-") || lower.startsWith("ext-ms-") || WINDOWS_SYSTEM_DLLS.has(lower)
  )
}

const isMacSystem = (dep: string) => dep.startsWith("/usr/lib/") || dep.startsWith("/System/")

/** What a dependency resolves to when the operating system provides it: never a file's path. */
const SYSTEM = Symbol("system")

/** Prefix-relative form of `path` (`@loader_path` etc. already substituted), or null outside it. */
const inPrefix = (root: string, path: string): string | null => {
  const rel = posix.isAbsolute(path) ? posix.relative(root, path) : posix.normalize(path)
  return rel.startsWith("..") || posix.isAbsolute(rel) ? null : rel
}

const machoCandidates = (
  view: PrefixView,
  from: string,
  dep: string,
  rpaths: readonly string[],
): string[] => {
  const sub = (p: string) =>
    p.replace(/^@loader_path/, posix.dirname(from)).replace(/^@executable_path/, "bin")
  if (dep.startsWith("@rpath/")) {
    const name = dep.slice("@rpath/".length)
    return rpaths.map((r) => posix.join(posix.isAbsolute(r) ? r : sub(r), name))
  }
  if (dep.startsWith("@")) return [sub(dep)]
  return [dep]
}

/**
 * Walk from `entries`. For Mach-O, `@rpath` resolves against the loading file's own LC_RPATHs
 * and those of the entry executables (dyld searches the whole load chain, which in a conda
 * prefix starts at one of them); `@executable_path` is `bin/`.
 */
export const closure = (
  format: BinaryFormat,
  view: PrefixView,
  entries: readonly string[],
): Closure => {
  const files = new Map<string, Set<string>>()
  const system = new Map<string, string>()
  const missing: { from: string; dep: string }[] = []
  const exeRpaths: string[] = []
  for (const entry of entries) {
    const b = view.inspect(entry)
    if (b?.format === "macho" && b.executable) {
      exeRpaths.push(
        ...b.rpaths.map((r) => r.replace(/^@(loader|executable)_path/, posix.dirname(entry))),
      )
    }
  }

  const resolve = (from: string, b: Binary, dep: string): string | null | typeof SYSTEM => {
    if (b.format === "macho") {
      if (isMacSystem(dep)) return SYSTEM
      for (const candidate of machoCandidates(view, from, dep, [...b.rpaths, ...exeRpaths])) {
        const rel = inPrefix(view.root, candidate)
        const found = rel === null ? null : view.find(rel)
        if (found !== null) return found
      }
      return null
    }
    if (b.format === "elf") {
      const dirs = [
        ...b.rpaths.map((r) => r.replace(/^\$\{?ORIGIN\}?/, posix.dirname(from))),
        "lib",
      ]
      for (const dir of dirs) {
        const rel = inPrefix(view.root, posix.join(dir, dep))
        const found = rel === null ? null : view.find(rel)
        if (found !== null) return found
      }
      return LINUX_SYSTEM_LIBS.has(dep) ? SYSTEM : null
    }
    // PE: the loading file's folder, then the folders a conda Python puts on the DLL path,
    // then MinGW's runtime folder, which only conda activation puts on PATH (the stager moves
    // those DLLs next to ccx.exe and gmsh.exe in Library/bin, as FreeCAD-Bundle does).
    for (const dir of [posix.dirname(from), "Library/bin", ".", "DLLs", MINGW_BIN]) {
      const found = view.find(posix.join(dir, dep))
      if (found !== null) return found
    }
    return isWindowsSystem(dep) ? SYSTEM : null
  }

  const queue = entries.map((entry) => ({ rel: view.real(entry), name: posix.basename(entry) }))
  while (queue.length > 0) {
    const next = queue.pop()
    if (next === undefined) continue
    const { rel, name } = next
    const names = files.get(rel)
    if (names !== undefined) {
      names.add(name)
      continue
    }
    files.set(rel, new Set([name]))
    const b = view.inspect(rel)
    if (b === null) continue
    for (const dep of b.deps) {
      const target = resolve(rel, b, dep)
      if (target === SYSTEM) {
        if (!system.has(dep)) system.set(dep, rel)
      } else if (target === null) missing.push({ from: rel, dep })
      else queue.push({ rel: view.real(target), name: posix.basename(target) })
    }
  }
  return { files, system, missing }
}
