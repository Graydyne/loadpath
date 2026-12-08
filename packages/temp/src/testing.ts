import { appendFileSync } from "node:fs"
import { basename, dirname, join, relative } from "node:path"
import { afterAll, expect, onTestFinished } from "vitest"
import { MADE_BY_LOG, type TempPrefix, makeTempDir, removeDir } from "./temp-dir.ts"

/*
 * Temp folders for tests: each one goes when the test that made it finishes, pass or fail, or, made
 * outside a test (at the top of a file, in beforeAll), when its file's tests are done. The global
 * teardown (test/global-setup.ts) fails the run if any `loadpath-*` folder is left.
 */

const afterFile: (() => unknown)[] = []

afterAll(async () => {
  const due = afterFile.splice(0)
  await Promise.allSettled(due.toReversed().map((cleanup) => Promise.resolve().then(cleanup)))
})

/** Run `cleanup` when this test finishes, or at the end of the file outside a test. */
export const whenDone = (cleanup: () => unknown): void => {
  try {
    onTestFinished(async () => {
      await cleanup()
    })
  } catch {
    // Not in a test: onTestFinished throws there.
    afterFile.push(cleanup)
  }
}

/** A fresh temp folder, removed with everything in it when this test (or file) is done. */
export const tempDir = (prefix: TempPrefix = "loadpath-test-"): string => {
  const dir = makeTempDir(prefix)
  noteMaker(dir)
  whenDone(() => removeDir(dir))
  return dir
}

/**
 * Note which test made `dir` in the run's MADE_BY_LOG, so a leak report can name it. The log is
 * a sibling of the folders, outside the `loadpath-*` names a leak check looks at.
 */
const noteMaker = (dir: string): void => {
  const { testPath, currentTestName } = expect.getState()
  const by = `${relative(process.cwd(), testPath ?? "?")}${currentTestName === undefined ? "" : ` > ${currentTestName}`}`
  appendFileSync(join(dirname(dir), MADE_BY_LOG), `${basename(dir)}\t${by}\n`)
}
