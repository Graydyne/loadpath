import { accessSync, constants, existsSync } from "node:fs"
import { delimiter, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/** Repo root: the nearest ancestor of this file holding pnpm-workspace.yaml. */
const findRepoRoot = (): string | undefined => {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (;;) {
    if (existsSync(join(dir, "pnpm-workspace.yaml"))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

const isExecutable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** What tool lookup reads from the machine; tests pass their own. */
export interface ToolHost {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly repoRoot: string | undefined
  readonly isExecutable: (path: string) => boolean
}

const nodeHost = (): ToolHost => ({ env: process.env, repoRoot: findRepoRoot(), isExecutable })

/**
 * Resolve a native tool: the env var (and nothing else when it is set), then
 * `<repo>/<dir>/<name>` for each of `localDirs` in order, then PATH. Returns undefined when none
 * of them is an executable file.
 */
export const resolveTool = (
  name: string,
  envVar: string,
  localDirs: readonly string[] = [".tools/env/bin"],
  host: ToolHost = nodeHost(),
): string | undefined => {
  const fromEnv = host.env[envVar]
  if (fromEnv !== undefined && fromEnv !== "")
    return host.isExecutable(fromEnv) ? fromEnv : undefined
  const { repoRoot } = host
  const local = repoRoot === undefined ? [] : localDirs.map((dir) => join(repoRoot, dir, name))
  const onPath = (host.env["PATH"] ?? "")
    .split(delimiter)
    .filter((dir) => dir !== "")
    .map((dir) => join(dir, name))
  return [...local, ...onPath].find(host.isExecutable)
}

/** ccx: LOADPATH_CCX, else the PaStiX build (scripts/build-ccx-pastix.sh), else conda-forge's. */
export const resolveCcx = (host: ToolHost = nodeHost()): string | undefined =>
  resolveTool("ccx", "LOADPATH_CCX", [".tools/ccx-pastix/bin", ".tools/env/bin"], host)
