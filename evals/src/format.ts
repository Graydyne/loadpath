import { execFile } from "node:child_process"
import { join } from "node:path"
import { promisify } from "node:util"

/*
 * Files the evals write into the repo (task references, recorded runs, REPORT.md) are formatted
 * as `bun run fmt` would, so regenerating them never leaves `bun run fmt:check` red.
 */

const ROOT = join(import.meta.dirname, "..", "..")

export const formatFiles = async (files: readonly string[]): Promise<void> => {
  if (files.length === 0) return
  await promisify(execFile)(join(ROOT, "node_modules", ".bin", "prettier"), ["--write", ...files], {
    cwd: ROOT,
  })
}
