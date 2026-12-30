/*
 * What the tools bundle contains, per platform. The bundle keeps the conda prefix layout (so
 * gmsh.py finds its library and Python finds its stdlib with no environment variables) and
 * keeps only: the three tools, the gmsh library Python loads with ctypes, the Python files the
 * mesher needs, and the native closure of all of those.
 */
import { posix } from "node:path"
import { type Platform, formatOf } from "./platform.ts"

/** Where the mesher's helper scripts go inside the tools bundle (and, under `packages/`, the repo). */
export const HELPERS_DIR = "mesher-gmsh/python"

/** Where scripts/build-ccx-pastix.sh records a build of ccx, inside the prefix it built. */
export const RECORD_DIR = "share/loadpath-ccx"

export const TOOL_NAMES = ["ccx", "python", "gmsh", "gmshHelpers"] as const
export type ToolName = (typeof TOOL_NAMES)[number]

/** One native tool a Loadpath session runs, and every place it can come from. */
export interface ToolSpec {
  /** Overrides every other place when set and non-empty. */
  readonly envVar: string
  /** Path inside a conda-layout prefix: macOS and Linux, then Windows. */
  readonly unix: string
  readonly windows: string
  /** A folder (the mesher helpers), so it is never looked up on PATH. */
  readonly folder: boolean
  /** Prefixes holding it in a source checkout, most preferred first. */
  readonly devPrefixes: readonly DevPrefix[]
}

/**
 * A prefix in a source checkout: inside its `.tools` bundle (one per clone, shared by every git
 * worktree; see checkout.ts), or among the checkout's own tracked files.
 */
export interface DevPrefix {
  readonly in: "tools" | "repo"
  readonly dir: string
}

/**
 * The single table of native tools. The runtime resolver (@loadpath/tools), the desktop, the
 * bundle build and verify all read it, so a tool's path cannot differ between them.
 */
export const TOOLS: { readonly [K in ToolName]: ToolSpec } = {
  ccx: {
    envVar: "LOADPATH_CCX",
    unix: "bin/ccx",
    windows: "Library/bin/ccx.exe",
    folder: false,
    // The PaStiX build (scripts/build-ccx-pastix.sh) before conda-forge's SPOOLES-only ccx.
    devPrefixes: [
      { in: "tools", dir: "ccx-pastix" },
      { in: "tools", dir: "env" },
    ],
  },
  python: {
    envVar: "LOADPATH_PYTHON",
    unix: "bin/python",
    windows: "python.exe",
    folder: false,
    devPrefixes: [{ in: "tools", dir: "env" }],
  },
  gmsh: {
    envVar: "LOADPATH_GMSH",
    unix: "bin/gmsh",
    windows: "Library/bin/gmsh.exe",
    folder: false,
    devPrefixes: [{ in: "tools", dir: "env" }],
  },
  gmshHelpers: {
    envVar: "LOADPATH_GMSH_HELPERS",
    unix: HELPERS_DIR,
    windows: HELPERS_DIR,
    folder: true,
    devPrefixes: [{ in: "repo", dir: "packages" }],
  },
}

/** A tool's path inside a conda-layout prefix. */
export const toolPathIn = (name: ToolName, windows: boolean): string =>
  windows ? TOOLS[name].windows : TOOLS[name].unix

/** Prefix-relative paths of the tools a Loadpath session runs, plus what bundling needs. */
export interface ToolLayout {
  readonly ccx: string
  readonly python: string
  readonly gmsh: string
  /** The library gmsh.py loads with ctypes (no binary links it, so the closure must start here). */
  readonly libgmsh: string
  /** Python's stdlib folder and its native-module folder. */
  readonly pythonLib: string
  readonly pythonDynload: string
  readonly sitePackages: string
  /**
   * Where micromamba puts `noarch: python` packages (python-gmsh's gmsh.py) when it installs a
   * Windows prefix on macOS or Linux: the Unix site-packages path, not `Lib/site-packages`. The
   * stager moves them back; null where the install and the target agree.
   */
  readonly crossSitePackages: string | null
}

export const PYTHON_VERSION = "3.12"

export const toolLayout = (p: Platform): ToolLayout => {
  const windows = formatOf(p) === "pe"
  const tools = {
    ccx: toolPathIn("ccx", windows),
    python: toolPathIn("python", windows),
    gmsh: toolPathIn("gmsh", windows),
  }
  if (windows) {
    return {
      ...tools,
      libgmsh: "Library/bin/gmsh.dll",
      pythonLib: "Lib",
      pythonDynload: "DLLs",
      sitePackages: "Lib/site-packages",
      crossSitePackages: `lib/python${PYTHON_VERSION}/site-packages`,
    }
  }
  const lib = `lib/python${PYTHON_VERSION}`
  return {
    // bin/python is a symlink to python3.12 in conda; the stager writes the real file there.
    ...tools,
    libgmsh: formatOf(p) === "macho" ? "lib/libgmsh.4.15.dylib" : "lib/libgmsh.so.4.15",
    pythonLib: lib,
    pythonDynload: `${lib}/lib-dynload`,
    sitePackages: `${lib}/site-packages`,
    crossSitePackages: null,
  }
}

/** Every tool's prefix-relative path on a platform: what tools/manifest.json records. */
export const toolPaths = (p: Platform): { readonly [K in ToolName]: string } => {
  const windows = formatOf(p) === "pe"
  return {
    ccx: toolPathIn("ccx", windows),
    python: toolPathIn("python", windows),
    gmsh: toolPathIn("gmsh", windows),
    gmshHelpers: toolPathIn("gmshHelpers", windows),
  }
}

/** Folder names dropped anywhere under Python's lib: tests, GUIs, installers, dev headers. */
const DROP_DIRS = new Set([
  "__pycache__",
  "test",
  "tests",
  "idlelib",
  "tkinter",
  "turtledemo",
  "ensurepip",
  "lib2to3",
  "pydoc_data",
  "venv",
  "sqlite3",
  "curses",
  "dbm",
  "include",
])

/** Stdlib native modules dropped: they pull in Tk, ncurses, SQLite and OpenSSL, or only test. */
const DROP_NATIVE_MODULES = new Set([
  "_tkinter",
  "_curses",
  "_curses_panel",
  "readline",
  "_dbm",
  "_gdbm",
  "_sqlite3",
  "_ssl",
  "_hashlib",
  "_ctypes_test",
  "_msi",
  "xxsubtype",
  "_xxtestfuzz",
])
const isDroppedNativeModule = (module: string) =>
  DROP_NATIVE_MODULES.has(module) || module.startsWith("_test") || module.startsWith("xxlimited")

const DROP_EXTENSIONS = [".pyi", ".pxd", ".a", ".lib", ".h", ".c", ".pyc", ".pdb", ".exe"]

/** Packages kept from site-packages; everything else there (pip, setuptools, ...) is dropped. */
const SITE_PACKAGES_KEEP = ["numpy", "gmsh.py"]

/** numpy parts `import numpy` never loads: Fortran wrapping, PyInstaller hooks, C headers. */
const NUMPY_DROP = [
  "numpy/f2py",
  "numpy/_pyinstaller",
  "numpy/_core/include",
  "numpy/random/_examples",
]

/**
 * Whether a file under Python's lib folder (path relative to the prefix) belongs in the bundle.
 * Paths outside Python's lib are decided by the closure, not here.
 */
export const keepPythonFile = (layout: ToolLayout, rel: string): boolean => {
  if (!rel.startsWith(`${layout.pythonLib}/`) && !rel.startsWith(`${layout.pythonDynload}/`)) {
    return false
  }
  const parts = rel.split("/")
  const name = parts.at(-1) ?? ""
  if (
    layout.crossSitePackages !== null &&
    rel.toLowerCase().startsWith(`${layout.crossSitePackages.toLowerCase()}/`)
  ) {
    return false // copied to its Windows place by the stager, never kept here
  }
  if (parts.some((part) => DROP_DIRS.has(part))) return false
  if (parts.some((part) => /^config-\d/.test(part))) return false // libpython.a, Makefile
  if (DROP_EXTENSIONS.some((ext) => name.endsWith(ext))) return false
  if (/\.(so|pyd)$/.test(name) && isDroppedNativeModule(name.split(".")[0] ?? "")) return false
  if (rel.startsWith(`${layout.sitePackages}/`)) {
    const inSite = rel.slice(layout.sitePackages.length + 1)
    if (!SITE_PACKAGES_KEEP.some((keep) => inSite === keep || inSite.startsWith(`${keep}/`))) {
      return false
    }
    if (NUMPY_DROP.some((drop) => inSite.startsWith(`${drop}/`))) return false
  }
  return true
}

/** True for a prefix-relative path that is a loadable native module or library. */
export const isNativeModule = (rel: string): boolean =>
  /\.(so|pyd|dylib|dll)$/.test(rel) || /\.so\.\d/.test(posix.basename(rel))
