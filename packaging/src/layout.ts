/*
 * What the tools bundle contains, per platform. The bundle keeps the conda prefix layout (so
 * gmsh.py finds its library and Python finds its stdlib with no environment variables) and
 * keeps only: the three tools, the gmsh library Python loads with ctypes, the Python files the
 * mesher needs, and the native closure of all of those.
 */
import { posix } from "node:path"
import { type Platform, formatOf } from "./platform.ts"

/** Prefix-relative paths of the tools a Loadpath session runs. */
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
}

export const PYTHON_VERSION = "3.12"

export const toolLayout = (p: Platform): ToolLayout => {
  if (formatOf(p) === "pe") {
    return {
      ccx: "Library/bin/ccx.exe",
      python: "python.exe",
      gmsh: "Library/bin/gmsh.exe",
      libgmsh: "Library/bin/gmsh.dll",
      pythonLib: "Lib",
      pythonDynload: "DLLs",
      sitePackages: "Lib/site-packages",
    }
  }
  const lib = `lib/python${PYTHON_VERSION}`
  return {
    ccx: "bin/ccx",
    // bin/python is a symlink to python3.12 in conda; the stager writes the real file here.
    python: "bin/python",
    gmsh: "bin/gmsh",
    libgmsh: formatOf(p) === "macho" ? "lib/libgmsh.4.15.dylib" : "lib/libgmsh.so.4.15",
    pythonLib: lib,
    pythonDynload: `${lib}/lib-dynload`,
    sitePackages: `${lib}/site-packages`,
  }
}

/** Where the mesher's helper scripts go inside the tools bundle. */
export const HELPERS_DIR = "mesher-gmsh/python"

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
