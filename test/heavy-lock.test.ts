import { spawnSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"

/*
 * scripts/heavy.sh runs one heavy job at a time across the machine. `bun run check` goes through
 * it, so `sh scripts/heavy.sh bun run check` calls it again from inside: that inner call must run,
 * not wait for the lock its own parent holds (it once waited for good, and every agent's check
 * queued behind it).
 */

const HEAVY = join(import.meta.dirname, "..", "scripts", "heavy.sh")

/** A lock held by a live process: this one. */
const heldLock = (): string => {
  const lock = join(tempDir(), "heavy.lock")
  mkdirSync(lock)
  writeFileSync(join(lock, "pid"), String(process.pid))
  return lock
}

const heavy = (env: Record<string, string>, ...command: string[]) =>
  spawnSync("sh", [HEAVY, ...command], {
    encoding: "utf8",
    timeout: 2_000,
    env: { ...process.env, ...env },
  })

describe("scripts/heavy.sh", () => {
  it("runs a job started from inside a heavy job at once: its parent holds the lock", () => {
    // What the outer heavy.sh hands its command, with the lock it took.
    const inner = heavy(
      { LOADPATH_HEAVY_LOCK: heldLock(), LOADPATH_HEAVY_HELD: "1" },
      "echo",
      "ran",
    )
    expect(inner.error).toBeUndefined()
    expect(inner.stdout.trim()).toBe("ran")
  })

  it("waits for a lock another job holds", () => {
    const outer = heavy({ LOADPATH_HEAVY_LOCK: heldLock(), LOADPATH_HEAVY_HELD: "" }, "echo", "ran")
    expect((outer.error as NodeJS.ErrnoException | undefined)?.code).toBe("ETIMEDOUT")
    expect(outer.stdout).toBe("")
  })
})
