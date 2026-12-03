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

/**
 * Resolve a native tool: the env var, then `<repo>/.tools/env/bin/<name>`, then PATH.
 * Returns undefined when none of them is an executable file.
 */
export const resolveTool = (name: string, envVar: string): string | undefined => {
  const fromEnv = process.env[envVar]
  if (fromEnv !== undefined && fromEnv !== "") return isExecutable(fromEnv) ? fromEnv : undefined
  const root = findRepoRoot()
  const local = root === undefined ? undefined : join(root, ".tools", "env", "bin", name)
  if (local !== undefined && isExecutable(local)) return local
  for (const dir of (process.env["PATH"] ?? "").split(delimiter)) {
    const candidate = join(dir, name)
    if (dir !== "" && isExecutable(candidate)) return candidate
  }
  return undefined
}
