import { accessSync, constants, existsSync } from "node:fs"
import { dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { type Checkout, checkoutOf, findCheckout } from "@loadpath/packaging/checkout"
import { TOOLS, type ToolName, toolPathIn } from "@loadpath/packaging/layout"
import { type Os, currentOs } from "@loadpath/packaging/os"
import { Context, Layer } from "effect"

export type { ToolName } from "@loadpath/packaging/layout"

/** Where each native tool is; null when it was not found (running it fails with ToolMissing). */
export type ToolPaths = { readonly [K in ToolName]: string | null }

/** What tool lookup reads from the machine; tests pass their own. */
export interface ToolLookup {
  readonly env: Readonly<Record<string, string | undefined>>
  /** A bundled tools prefix (a packaged app's `<resources>/tools`), searched before the repo. */
  readonly prefix: string | null
  /** The source checkout, for each tool's dev prefixes; null when there is none. */
  readonly root: Checkout | null
  /** Path syntax, PATH splitting and which tool layout (Windows or conda's Unix one) applies. */
  readonly os: Os
  /** For a folder tool (the helpers) this means the folder can be entered. */
  readonly isExecutable: (path: string) => boolean
}

const isExecutable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Names the tools root explicitly: a compiled CLI has no module-relative paths to search from. */
export const TOOLS_ROOT_ENV = "LOADPATH_TOOLS_ROOT"

/** This module's folder, when it is a real file (not inside a compiled single binary). */
const moduleDir = (): string[] => {
  try {
    const dir = dirname(fileURLToPath(import.meta.url))
    return existsSync(dir) ? [dir] : []
  } catch {
    return []
  }
}

/**
 * The source checkout: `root` when given, else LOADPATH_TOOLS_ROOT, else the nearest one (see
 * findCheckout) above this module, the working directory or the executable. Never a package
 * manager's file, so the lookup survives a change of package manager and a compiled CLI.
 */
export const toolsCheckout = (
  env: Readonly<Record<string, string | undefined>>,
  root: string | null = null,
): Checkout | null => {
  const fromEnv = env[TOOLS_ROOT_ENV]
  const named = root ?? (fromEnv !== undefined && fromEnv !== "" ? fromEnv : null)
  if (named !== null) return checkoutOf(named)
  return findCheckout([...moduleDir(), process.cwd(), dirname(process.execPath)])
}

/**
 * This machine: its environment and platform, the checkout (see {@link toolsCheckout}) and, in a
 * packaged app, the bundle prefix `<resources>/tools`.
 */
export const nodeLookup = (
  options: { readonly prefix?: string | null; readonly root?: string | null } = {},
): ToolLookup => ({
  env: process.env,
  prefix: options.prefix ?? null,
  root: toolsCheckout(process.env, options.root ?? null),
  os: currentOs(),
  isExecutable,
})

const resolveOne = (name: ToolName, lookup: ToolLookup): string | null => {
  const spec = TOOLS[name]
  const fromEnv = lookup.env[spec.envVar]
  // A set variable is the user's choice: a wrong path is reported, never silently replaced.
  if (fromEnv !== undefined && fromEnv !== "") return lookup.isExecutable(fromEnv) ? fromEnv : null
  const { os, root } = lookup
  /** `rel` is a POSIX path from the TOOLS table; join it with this OS's separator. */
  const inPrefix = (prefix: string, rel: string): string => os.path.join(prefix, ...rel.split("/"))
  const rel = toolPathIn(name, os.windows)
  const prefixes = [
    ...(lookup.prefix === null ? [] : [lookup.prefix]),
    ...(root === null
      ? []
      : spec.devPrefixes.map((p) => inPrefix(p.in === "tools" ? root.tools : root.repo, p.dir))),
  ]
  const fileName = rel.split("/").at(-1) ?? rel
  const onPath = spec.folder
    ? []
    : os.searchPath(lookup.env).map((dir) => os.path.join(dir, fileName))
  return [...prefixes.map((p) => inPrefix(p, rel)), ...onPath].find(lookup.isExecutable) ?? null
}

/**
 * Find every native tool: its LOADPATH_* variable (and nothing else when that is set), then
 * the bundle prefix, then the checkout's dev prefixes (the PaStiX ccx first), then PATH. The places
 * come from the TOOLS table in packaging/src/layout.ts.
 */
export const resolveTools = (lookup: ToolLookup = nodeLookup()): ToolPaths => ({
  ccx: resolveOne("ccx", lookup),
  python: resolveOne("python", lookup),
  gmsh: resolveOne("gmsh", lookup),
  gmshHelpers: resolveOne("gmshHelpers", lookup),
})

/** The native tools a session runs. Provide it once at the edge; nothing reads process.env. */
export class Tools extends Context.Service<Tools, ToolPaths>()("@loadpath/tools/Tools") {
  /** Resolved from this machine's environment and repo checkout, once per layer build. */
  static readonly layer: Layer.Layer<Tools> = Layer.sync(Tools, () => resolveTools())
  static readonly layerOf = (paths: ToolPaths): Layer.Layer<Tools> => Layer.succeed(Tools, paths)
}
