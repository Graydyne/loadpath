import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

/**
 * A source checkout: its own files (the mesher helpers, the examples) and the `.tools` bundle it
 * runs. The bundle is untracked, so a linked git worktree has none and runs its main worktree's.
 */
export interface Checkout {
  /** The working tree itself: the linked worktree, when it is one. */
  readonly repo: string
  /** The `.tools` folder: the checkout's own, else its main worktree's. */
  readonly tools: string
}

/** What checkout lookup reads; tests pass their own. */
export interface Disk {
  readonly exists: (path: string) => boolean
  /** A file's text; null when it is missing or a folder. */
  readonly readText: (path: string) => string | null
}

export const nodeDisk: Disk = {
  exists: existsSync,
  readText: (path) => {
    try {
      return readFileSync(path, "utf8")
    } catch {
      return null
    }
  },
}

/**
 * The main worktree of the linked git worktree at `dir`; null when `dir` is not one. A linked
 * worktree's `.git` is a file naming its git dir, whose `commondir` names the main `.git`.
 */
const mainWorktree = (dir: string, disk: Disk): string | null => {
  const gitFile = disk.readText(join(dir, ".git"))
  const gitDir = gitFile?.match(/^gitdir:\s*(.+?)\s*$/m)?.[1]
  if (gitDir === undefined) return null
  const at = resolve(dir, gitDir)
  // A submodule's `.git` file names a git dir with no `commondir`: it is not a worktree.
  const common = disk.readText(join(at, "commondir"))
  return common === null ? null : dirname(resolve(at, common.trim()))
}

/** The checkout at `dir`: null when neither it nor (as a linked worktree) its main has `.tools`. */
export const checkoutAt = (dir: string, disk: Disk = nodeDisk): Checkout | null => {
  const own = join(dir, ".tools")
  if (disk.exists(own)) return { repo: dir, tools: own }
  const main = mainWorktree(dir, disk)
  const shared = main === null ? null : join(main, ".tools")
  return shared !== null && disk.exists(shared) ? { repo: dir, tools: shared } : null
}

/** The nearest checkout at or above each of `starts`, in order; null when there is none. */
export const findCheckout = (starts: readonly string[], disk: Disk = nodeDisk): Checkout | null => {
  for (const start of starts) {
    for (let dir = start; ; dir = dirname(dir)) {
      const found = checkoutAt(dir, disk)
      if (found !== null) return found
      if (dirname(dir) === dir) break
    }
  }
  return null
}

/** The checkout named by `repo`, which is one even when no `.tools` is found (tools then fail). */
export const checkoutOf = (repo: string, disk: Disk = nodeDisk): Checkout =>
  checkoutAt(repo, disk) ?? { repo, tools: join(repo, ".tools") }
