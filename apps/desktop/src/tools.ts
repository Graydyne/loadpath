import { accessSync, constants } from "node:fs"
import { dirname, join } from "node:path"
import type { ToolPaths } from "@loadpath/server"

/**
 * The native tools Loadpath runs, with the env var that overrides each and where each sits in
 * a conda-layout tools prefix: `<repo>/.tools/env` in dev, `<resources>/tools` in a packaged
 * app (staged by packaging/src/build.ts; a test keeps the two layouts in step).
 */
const TOOLS = [
  { key: "ccx", envVar: "LOADPATH_CCX", unix: "bin/ccx", windows: "Library/bin/ccx.exe" },
  { key: "python", envVar: "LOADPATH_PYTHON", unix: "bin/python", windows: "python.exe" },
  { key: "gmsh", envVar: "LOADPATH_GMSH", unix: "bin/gmsh", windows: "Library/bin/gmsh.exe" },
  {
    key: "gmshHelpers",
    envVar: "LOADPATH_GMSH_HELPERS",
    unix: "mesher-gmsh/python",
    windows: "mesher-gmsh/python",
  },
] as const

export const isExecutable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

export interface ToolLookup {
  readonly env: Readonly<Record<string, string | undefined>>
  /** `<prefix>/bin` of the tools prefix (`<repo>/.tools/env/bin` in dev); null when there is none. */
  readonly binDir: string | null
  readonly isExecutable: (path: string) => boolean
  /** Picks the prefix layout; default: this process's platform. */
  readonly platform?: NodeJS.Platform
}

/**
 * Paths for the session's native tools: a non-empty LOADPATH_* env var wins, then the tool in
 * the prefix around `binDir`. A tool found in neither is left out, so the session falls back to
 * its own lookup (PATH, or the mesher's own helper folder) and reports ToolMissing with a fix
 * when that fails too.
 */
export const resolveToolPaths = (lookup: ToolLookup): ToolPaths => {
  const windows = (lookup.platform ?? process.platform) === "win32"
  const prefix = lookup.binDir === null ? null : dirname(lookup.binDir)
  const paths: { -readonly [K in keyof ToolPaths]: string } = {}
  for (const tool of TOOLS) {
    const fromEnv = lookup.env[tool.envVar]
    if (fromEnv !== undefined && fromEnv !== "") {
      paths[tool.key] = fromEnv
      continue
    }
    if (prefix === null) continue
    const local = join(prefix, ...(windows ? tool.windows : tool.unix).split("/"))
    if (lookup.isExecutable(local)) paths[tool.key] = local
  }
  return paths
}
