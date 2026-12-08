import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
  MADE_BY_LOG,
  OWNER_FILE,
  ownedTempDirScoped,
  sweepAbandoned,
  tempDirScoped,
  withTempDir,
  withTempDirSync,
} from "../src/index.ts"
import { tempDir } from "../src/testing.ts"

/** The pid of a process that has exited. */
const deadPid = (): number => {
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"])
  return Number(child.stdout.toString())
}

describe("a scoped temp folder", () => {
  it("is there while its scope is open and gone when it closes", async () => {
    let seen = ""
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          seen = yield* tempDirScoped("loadpath-temp-test-")
          expect(existsSync(seen)).toBe(true)
        }),
      ),
    )
    expect(seen).toContain("loadpath-temp-test-")
    expect(existsSync(seen)).toBe(false)
  })

  it("is removed when the work in its scope fails", async () => {
    let seen = ""
    const failed = await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          Effect.gen(function* () {
            seen = yield* tempDirScoped("loadpath-temp-test-")
            writeFileSync(join(seen, "half-written"), "x")
            return yield* Effect.fail("boom")
          }),
        ),
      ),
    )
    expect(failed._tag).toBe("Failure")
    expect(existsSync(seen)).toBe(false)
  })

  it("is removed after withTempDir's work, whether it resolves or throws", async () => {
    let first = ""
    expect(await withTempDir("loadpath-temp-test-", async (dir) => (first = dir).length)).toBe(
      first.length,
    )
    expect(existsSync(first)).toBe(false)
    let second = ""
    const boom = new Error("boom")
    // The caller gets the very error its work threw, not a wrapper.
    await expect(
      withTempDir("loadpath-temp-test-", async (dir) => {
        second = dir
        throw boom
      }),
    ).rejects.toBe(boom)
    expect(existsSync(second)).toBe(false)
  })

  it("is removed after withTempDirSync's work, whether it returns or throws", () => {
    let first = ""
    expect(withTempDirSync("loadpath-temp-test-", (dir) => (first = dir).length)).toBe(first.length)
    expect(existsSync(first)).toBe(false)
    let second = ""
    const boom = new Error("boom")
    let thrown: unknown
    try {
      withTempDirSync("loadpath-temp-test-", (dir) => {
        second = dir
        throw boom
      })
    } catch (e) {
      thrown = e
    }
    expect(thrown).toBe(boom)
    expect(existsSync(second)).toBe(false)
  })
})

describe("an owned temp folder", () => {
  it("says which process owns it, and goes with its scope", async () => {
    let seen = ""
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          seen = yield* ownedTempDirScoped("loadpath-temp-test-")
          expect(readFileSync(join(seen, OWNER_FILE), "utf8").trim()).toBe(String(process.pid))
        }),
      ),
    )
    expect(existsSync(seen)).toBe(false)
  })

  it("is noted in a test run's leak log with the test line that made it", async () => {
    const seen = await Effect.runPromise(Effect.scoped(ownedTempDirScoped("loadpath-temp-test-")))
    const log = readFileSync(join(dirname(seen), MADE_BY_LOG), "utf8")
    expect(log).toMatch(
      new RegExp(`^${basename(seen)}\\t\\S*packages/temp/test/temp-dir\\.test\\.ts:\\d+$`, "m"),
    )
  })
})

/** A folder in `root` with a file in it, owned by `pid` when given. */
const owned = (root: string, name: string, pid: number | null): string => {
  const dir = join(root, name)
  mkdirSync(dir)
  writeFileSync(join(dir, "mesh.inp"), "*NODE\n")
  if (pid !== null) writeFileSync(join(dir, OWNER_FILE), `${pid}\n`)
  return dir
}

describe("the sweep of abandoned folders", () => {
  it("removes the folders whose owner has exited, and only those", async () => {
    const root = tempDir()
    const dead = owned(root, "loadpath-session-dead01", deadPid())
    const live = owned(root, "loadpath-session-live01", process.pid)
    const unowned = owned(root, "loadpath-session-legacy", null)
    const garbage = owned(root, "loadpath-session-garbage", null)
    writeFileSync(join(garbage, OWNER_FILE), "not a pid")
    const foreign = owned(root, "someone-else-dead01", deadPid())

    const removed = await Effect.runPromise(sweepAbandoned(root))

    expect(removed).toEqual([dead])
    expect(existsSync(dead)).toBe(false)
    expect(existsSync(live)).toBe(true)
    expect(existsSync(unowned)).toBe(true)
    expect(existsSync(garbage)).toBe(true)
    expect(existsSync(foreign)).toBe(true)
  })

  it("finds nothing to do in a folder that is missing", async () => {
    expect(await Effect.runPromise(sweepAbandoned(join(tempDir(), "missing")))).toEqual([])
  })
})

describe("the test helper", () => {
  let fromEarlierTest = ""

  it("makes a folder that lasts for the test", () => {
    fromEarlierTest = tempDir("loadpath-temp-test-")
    writeFileSync(join(fromEarlierTest, "file"), "x")
    expect(existsSync(fromEarlierTest)).toBe(true)
  })

  it("has removed the folder once that test finished", () => {
    expect(fromEarlierTest).not.toBe("")
    expect(existsSync(fromEarlierTest)).toBe(false)
  })

  let fromFailedTest = ""

  it.fails("makes a folder in a test that then fails", () => {
    fromFailedTest = tempDir("loadpath-temp-test-")
    throw new Error("the test failed")
  })

  it("has removed the failed test's folder too", () => {
    expect(fromFailedTest).not.toBe("")
    expect(existsSync(fromFailedTest)).toBe(false)
  })
})
