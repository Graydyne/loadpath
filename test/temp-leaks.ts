import { readFileSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { MADE_BY_LOG, OWNER_FILE } from "@loadpath/temp"

/*
 * The run's temp folder (isolate-user-folders.ts) after the tests: every `loadpath-*` folder still
 * in it is one a test, or the code under test, made and never removed. A folder whose owner process
 * still runs (a session's scratch) is not a leak yet: its owner removes it when it ends, or the
 * next start's sweep does once it is gone.
 */

export interface TempLeaks {
  readonly leaked: readonly string[]
  /** Owned by a process that is still running, and so left in place. */
  readonly live: readonly string[]
}

const ownerOf = (dir: string): number | null => {
  try {
    const pid = Number(readFileSync(join(dir, OWNER_FILE), "utf8"))
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

/** The `loadpath-*` folders left in `root`, split by whether a running process owns them. */
export const findTempLeaks = (root: string, isAlive: (pid: number) => boolean): TempLeaks => {
  const names = readdirSync(root).filter((name) => name.startsWith("loadpath-"))
  const live = names.filter((name) => {
    const owner = ownerOf(join(root, name))
    return owner !== null && isAlive(owner)
  })
  return { leaked: names.filter((name) => !live.includes(name)), live }
}

/** Each leaked folder, with the test that made it when MADE_BY_LOG names one. */
export const describeLeaks = (root: string, leaked: readonly string[]): string[] => {
  let log = ""
  try {
    log = readFileSync(join(root, MADE_BY_LOG), "utf8")
  } catch {
    // No test made a folder with tempDir.
  }
  const makers = new Map(
    log
      .split("\n")
      .filter((line) => line.includes("\t"))
      .map((line): [string, string] => {
        const [name = "", by = ""] = line.split("\t")
        return [name, by]
      }),
  )
  return leaked.map((name) => {
    const by = makers.get(name)
    return by === undefined ? name : `${name} (made by ${by})`
  })
}

/** Remove everything in `root` but `keep`, and `root` itself when nothing is kept. */
export const clearRunFolder = (root: string, keep: readonly string[]): void => {
  if (keep.length === 0) {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
    return
  }
  for (const name of readdirSync(root))
    if (!keep.includes(name))
      rmSync(join(root, name), { recursive: true, force: true, maxRetries: 3 })
}
