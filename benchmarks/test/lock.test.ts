import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Result } from "effect"
import { expect, it } from "vitest"
import { acquireRunLock } from "../src/lock.ts"

it("lets one bench run use a runs folder at a time", () => {
  const dir = mkdtempSync(join(tmpdir(), "loadpath-bench-lock-"))
  // A live process other than this one holds the lock: the parent process.
  writeFileSync(join(dir, ".lock"), String(process.ppid))
  expect(Result.isFailure(acquireRunLock(dir))).toBe(true)

  // A lock left by a process that no longer exists is taken over.
  writeFileSync(join(dir, ".lock"), "99999999")
  const first = acquireRunLock(dir)
  if (Result.isFailure(first)) throw new Error(first.failure)
  first.success()
  const again = acquireRunLock(dir)
  expect(Result.isSuccess(again)).toBe(true)
})
