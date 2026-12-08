import { readFile, readdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
import { OWNER_FILE, removeDir } from "./temp-dir.ts"

/** Whether a process with this pid is running (one of another user's counts: it is not ours). */
export const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM"
  }
}

/** The pid in a folder's owner file; null when it has none (not owned) or it is not a pid. */
const ownerOf = async (dir: string): Promise<number | null> => {
  const text = await readFile(join(dir, OWNER_FILE), "utf8").catch(() => null)
  if (text === null || !/^\d+\s*$/.test(text)) return null
  const pid = Number(text)
  return pid > 0 ? pid : null
}

/**
 * Remove the `loadpath-*` folders in `root` (default: the OS temp folder) whose owner process has
 * exited: what a crashed or killed session left behind. A folder without an owner file is left
 * alone, and so is any whose owner still runs. Answers the folders it removed.
 */
export const sweepAbandoned = Effect.fn("Temp.sweepAbandoned")(function* (root: string = tmpdir()) {
  const entries = yield* Effect.promise(() =>
    readdir(root, { withFileTypes: true }).catch(() => []),
  )
  const candidates = entries
    .filter((e) => e.isDirectory() && e.name.startsWith("loadpath-"))
    .map((e) => join(root, e.name))
  const removed = yield* Effect.forEach(
    candidates,
    (dir) =>
      Effect.promise(async () => {
        const owner = await ownerOf(dir)
        if (owner === null || isAlive(owner)) return []
        await removeDir(dir).catch(() => undefined)
        return [dir]
      }),
    { concurrency: 8 },
  )
  return removed.flat().toSorted()
})
