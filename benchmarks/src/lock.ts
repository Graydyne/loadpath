import { mkdirSync, openSync, readFileSync, rmSync, writeSync, closeSync } from "node:fs"
import { join } from "node:path"
import { Result } from "effect"

/*
 * One `bun run bench` at a time per runs folder. Every run writes its scratch files to
 * `<runs>/<case>/<mesh>` and clears that folder first, so a second run in the same checkout would
 * delete the files the first one is still solving into (and both runs' timings would be wrong).
 */

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/** Take the runs-folder lock; the success value releases it. Fails while another live run holds it. */
export const acquireRunLock = (runsDir: string): Result.Result<() => void, string> => {
  mkdirSync(runsDir, { recursive: true })
  const path = join(runsDir, ".lock")
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx")
      writeSync(fd, String(process.pid))
      closeSync(fd)
      return Result.succeed(() => rmSync(path, { force: true }))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      const holder = Number.parseInt(readFileSync(path, "utf8"), 10)
      if (Number.isInteger(holder) && holder !== process.pid && alive(holder)) {
        return Result.fail(
          `another bun run bench (pid ${holder}) is using ${runsDir}; wait for it to finish`,
        )
      }
      rmSync(path, { force: true }) // left behind by a run that died
    }
  }
  return Result.fail(`could not take the lock ${path}`)
}
