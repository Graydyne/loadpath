import { type ChildProcess, spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"

/*
 * scripts/heavy.sh runs one heavy job at a time across the machine, in the order they arrived. Each
 * caller takes a ticket in `<lock>.queue`; only the oldest live ticket may take the `mkdir` lock,
 * which older copies of the script in other worktrees still take directly. `bun run check` goes
 * through it, so `sh scripts/heavy.sh bun run check` calls it again from inside: that inner call must
 * run, not wait for the lock its own parent holds (it once waited for good, and every agent's check
 * queued behind it). Every test uses its own lock in a temp folder, never the machine's real one.
 */

const HEAVY = join(import.meta.dirname, "..", "scripts", "heavy.sh")

/** A fresh lock path whose queue is empty and which nobody holds. */
const freshLock = (): string => join(tempDir(), "heavy.lock")

/** Hold `lock` the way an old copy of heavy.sh does: the folder, with a live pid in it (this one). */
const holdOldStyle = (lock: string): void => {
  mkdirSync(lock)
  writeFileSync(join(lock, "pid"), String(process.pid))
}

/** A pid no process has any more. */
const deadPid = (): number => {
  const gone = spawnSync("true")
  if (gone.pid === undefined) throw new Error("could not start `true`")
  return gone.pid
}

const envFor = (lock: string): NodeJS.ProcessEnv => ({
  ...process.env,
  LOADPATH_HEAVY_LOCK: lock,
  LOADPATH_HEAVY_HELD: "",
  LOADPATH_HEAVY_POLL: "0.1",
  // The laptop is often busy with other agents' work; these jobs are tiny.
  LOADPATH_HEAVY_MAX_LOAD: "100000",
})

const heavySync = (env: NodeJS.ProcessEnv, ...command: string[]) =>
  spawnSync("sh", [HEAVY, ...command], { encoding: "utf8", timeout: 5_000, env })

interface Waiter {
  readonly child: ChildProcess
  readonly stderr: () => string
  readonly done: Promise<number | null>
}

/** Start heavy.sh in the background; it is killed when the test ends if it is still waiting. */
const startHeavy = (lock: string, ...command: string[]): Waiter => {
  const child = spawn("sh", [HEAVY, ...command], { env: envFor(lock), stdio: "pipe" })
  let stderr = ""
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString()
  })
  const done = new Promise<number | null>((resolve) => child.on("exit", resolve))
  whenDone(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM")
    return done
  })
  return { child, stderr: () => stderr, done }
}

const tickets = (lock: string): string[] =>
  existsSync(`${lock}.queue`) ? readdirSync(`${lock}.queue`) : []

const until = async (what: string, ok: () => boolean): Promise<void> => {
  const deadline = Date.now() + 5_000
  while (!ok()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

describe("scripts/heavy.sh", () => {
  it("runs a job started from inside a heavy job at once: its parent holds the lock", () => {
    const lock = freshLock()
    holdOldStyle(lock)
    const inner = heavySync({ ...envFor(lock), LOADPATH_HEAVY_HELD: "1" }, "echo", "ran")
    expect(inner.error).toBeUndefined()
    expect(inner.stdout.trim()).toBe("ran")
    expect(tickets(lock)).toEqual([])
  })

  it("waits while an old copy of the script holds the lock, then runs once it lets go", async () => {
    const lock = freshLock()
    holdOldStyle(lock)
    const waiter = startHeavy(lock, "sh", "-c", 'cat "$0/pid"', lock)
    let out = ""
    waiter.child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString()
    })
    await until("the waiter to queue", () => waiter.stderr().includes("position 1 in queue"))
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(out).toBe("")
    rmSync(lock, { recursive: true })
    expect(await waiter.done).toBe(0)
    // It held the same lock folder while it ran, so an old copy would have waited for it.
    expect(out.trim()).toBe(String(waiter.child.pid))
    expect(existsSync(lock)).toBe(false)
    expect(tickets(lock)).toEqual([])
  })

  it("runs three waiters in the order they arrived", async () => {
    const lock = freshLock()
    const log = join(tempDir(), "order.log")
    holdOldStyle(lock)
    const waiters: Waiter[] = []
    for (const name of ["first", "second", "third"]) {
      const waiter = startHeavy(lock, "sh", "-c", 'echo "$0" >>"$1"; sleep 0.2', name, log)
      waiters.push(waiter)
      const queued = waiters.length
      await until(`${name} to queue`, () => waiter.stderr().includes(`position ${queued} in queue`))
    }
    rmSync(lock, { recursive: true })
    expect(await Promise.all(waiters.map((waiter) => waiter.done))).toEqual([0, 0, 0])
    expect(readFileSync(log, "utf8").split("\n").filter(Boolean)).toEqual([
      "first",
      "second",
      "third",
    ])
  })

  it("skips the ticket of a waiter that died", () => {
    const lock = freshLock()
    const queue = `${lock}.queue`
    mkdirSync(queue)
    const stale = `000000000001.${deadPid()}`
    writeFileSync(join(queue, stale), "")
    const run = heavySync(envFor(lock), "echo", "ran")
    expect(run.error).toBeUndefined()
    expect(run.stdout.trim()).toBe("ran")
    expect(tickets(lock)).toEqual([])
  })

  it("takes back a lock whose holder died", () => {
    const lock = freshLock()
    mkdirSync(lock)
    writeFileSync(join(lock, "pid"), String(deadPid()))
    const run = heavySync(envFor(lock), "echo", "ran")
    expect(run.stdout.trim()).toBe("ran")
    expect(existsSync(lock)).toBe(false)
  })

  it("leaves no ticket behind when a waiter is stopped", async () => {
    const lock = freshLock()
    holdOldStyle(lock)
    const waiter = startHeavy(lock, "echo", "ran")
    await until("the waiter to queue", () => tickets(lock).length === 1)
    waiter.child.kill("SIGTERM")
    await waiter.done
    expect(tickets(lock)).toEqual([])
    expect(existsSync(join(lock, "pid"))).toBe(true)
  })
})
