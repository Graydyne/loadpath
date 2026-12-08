import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunAnswered, SessionEvent } from "@loadpath/contracts"
import { solveDeck } from "@loadpath/solver-calculix"
import { ToolsLive, resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect, Result } from "effect"
import { describe, expect, it } from "vitest"
import { type ToolPaths, createSession } from "../src/session.ts"
import { claude, example, fail, maya, ok, tempDir } from "./helpers.ts"
import { oneTetDeck } from "./one-tet-deck.ts"

/**
 * The tool processes this test process started that are still in the process table: running, or
 * exited but not yet reaped (macOS shows those as `(ccx)` or `<defunct>`). Once study.cancel has
 * answered there must be none, in either state. The `ps` running this check is left out.
 */
const toolChildren = (): string[] =>
  execFileSync("ps", ["-A", "-o", "ppid=,pid=,stat=,args="], { encoding: "utf8" })
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter(([ppid, , , cmd]) => ppid === String(process.pid) && cmd !== "ps")
    // pid, state and the whole command line, so a failure says which process was left and why.
    .map(([, pid, stat, ...args]) => `${pid ?? ""} ${stat ?? ""} ${args.join(" ")}`)

/** True once `pid` has exited (or is only a zombie awaiting its parent), within two seconds. */
const gone = async (pid: number): Promise<boolean> => {
  for (let i = 0; i < 200; i++) {
    const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" })
    if (stat.stdout.trim() === "" || stat.stdout.trim().startsWith("Z")) return true
    await new Promise((r) => setTimeout(r, 10))
  }
  return false
}

const setUp = async (stepPath: string, tools: ToolPaths = {}) => {
  const scratch = tempDir("loadpath-cancel-scratch-")
  const session = createSession({ workDir: tempDir(), scratchDir: scratch, tools })
  const events: SessionEvent[] = []
  session.subscribe((e) => events.push(e))
  await ok(session, { cmd: "geometry.import", path: stepPath })
  await ok(session, {
    cmd: "selection.name",
    name: "holes.mount",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "-Z",
  })
  return { session, events, scratch }
}

const solving = (events: SessionEvent[]) =>
  new Promise<void>((done) => {
    const poll = setInterval(() => {
      if (events.some((e) => e.type === "run.progress" && e.progress.stage === "solving")) {
        clearInterval(poll)
        done()
      }
    }, 5)
  })

describe("study.cancel", () => {
  it("answers NothingToCancel (retry never) when nothing is running", async () => {
    const { session } = await setUp(example("l-bracket"))
    const error = await fail(session, { cmd: "study.cancel" }, claude)
    expect(error).toMatchObject({ code: "NothingToCancel", retry: "never" })
  })

  it("stops a solve mid-way: no ccx left, scratch removed, history untouched, next run works", async () => {
    const { session, events, scratch } = await setUp(example("l-bracket"))
    await ok(session, { cmd: "mesh.set", size: "1.5 mm" })
    const before = session.snapshot()
    const run = session.execute({ cmd: "study.run" }, maya)
    await solving(events)
    // Allowed while Busy, from an agent.
    const cancelled = await ok(session, { cmd: "study.cancel" }, claude)
    expect(cancelled.value).toEqual({ cancelled: "run" })
    const reply = await run
    expect(reply).toMatchObject({ ok: false, error: { code: "RunCancelled", retry: "never" } })
    expect(events).toContainEqual({ type: "run.cancelled", author: maya, kind: "run", by: claude })
    expect(events.some((e) => e.type === "run.failed")).toBe(false)
    expect(toolChildren()).toEqual([])
    expect(readdirSync(scratch).filter((d) => d.startsWith("run-"))).toEqual([])
    const after = session.snapshot()
    expect(after.history).toEqual(before.history)
    expect(after.results).toBeNull()
    expect(after.run).toEqual({ state: "idle" })

    await ok(session, { cmd: "mesh.set", size: "4 mm" })
    await ok(session, { cmd: "study.run" })
    expect(session.snapshot().results?.stale).toBe(false)
  }, 300_000)
})

describe("a failed or cancelled re-solve keeps the last good result", () => {
  it("keeps it, stale, saying the last run failed", async () => {
    const dir = tempDir()
    const part = join(dir, "bracket.step")
    copyFileSync(example("l-bracket"), part)
    const { session } = await setUp(part)
    await ok(session, { cmd: "mesh.set", size: "4 mm" })
    const first = await ok(session, { cmd: "study.run" })
    rmSync(part)
    expect(existsSync(part)).toBe(false)
    await ok(session, { cmd: "mesh.set", size: "5 mm" })
    await fail(session, { cmd: "study.run" })
    const results = session.snapshot().results
    expect(results?.summary).toEqual((first.value as RunAnswered).summary)
    expect(results?.stale).toBe(true)
    expect(results?.staleReason).toMatch(/^Last run failed: /)
  }, 300_000)

  it("keeps it, stale, saying the last run was cancelled", async () => {
    const { session, events } = await setUp(example("l-bracket"))
    await ok(session, { cmd: "mesh.set", size: "4 mm" })
    const first = await ok(session, { cmd: "study.run" })
    expect(session.snapshot().results).toMatchObject({ stale: false, staleReason: null })
    await ok(session, { cmd: "mesh.set", size: "1.5 mm" })
    events.length = 0
    const run = session.execute({ cmd: "study.run" }, maya)
    await solving(events)
    await ok(session, { cmd: "study.cancel" }, maya)
    await run
    const results = session.snapshot().results
    expect(results?.summary).toEqual((first.value as RunAnswered).summary)
    expect(results?.stale).toBe(true)
    expect(results?.staleReason).toBe("Last run was cancelled.")
  }, 300_000)
})

describe("cancelling a solve", () => {
  it("answers only once every tool process it started has exited and been reaped", async () => {
    // A stand-in ccx at a new path, so the solver first probes it (three runs at once, which
    // cannot be interrupted). Cancelling then must wait for those runs, not answer while they live.
    const bin = tempDir("loadpath-cancel-probe-")
    const fake = join(bin, "ccx")
    const pids = join(bin, "pids")
    writeFileSync(fake, `#!/bin/sh\necho $$ >> "${pids}"\nexec sleep 2\n`, { mode: 0o755 })
    const { session, events } = await setUp(example("l-bracket"), { ccx: fake })
    await ok(session, { cmd: "mesh.set", size: "4 mm" })
    const run = session.execute({ cmd: "study.run" }, maya)
    await solving(events)
    while (!existsSync(pids) || readFileSync(pids, "utf8").trim().split("\n").length < 3)
      await new Promise((r) => setTimeout(r, 5))
    await ok(session, { cmd: "study.cancel" }, claude)
    expect(toolChildren()).toEqual([])
    expect(await run).toMatchObject({ ok: false, error: { code: "RunCancelled" } })
  }, 120_000)
  it("releases the solver's lock on its work folder, so the next solve there runs", async () => {
    const workDir = tempDir("loadpath-cancel-lock-")
    const deck = {
      deck: oneTetDeck("*EL PRINT, ELSET=EALL\nS"),
      workDir,
      nodeCount: 10,
      elementCount: 1,
    }
    // A stand-in ccx that holds the folder's lock until killed, and says its pid.
    const bin = tempDir("loadpath-cancel-bin-")
    const fake = join(bin, "ccx")
    const pidFile = join(bin, "pid")
    writeFileSync(fake, `#!/bin/sh\necho $$ > "${pidFile}"\nexec sleep 60\n`, { mode: 0o755 })
    const controller = new AbortController()
    const withFake = toolsLayer({ ...resolveTools(), ccx: fake })
    const first = Effect.runPromise(Effect.result(solveDeck(deck)).pipe(Effect.provide(withFake)), {
      signal: controller.signal,
    }).catch((e: unknown) => e)
    while (!existsSync(pidFile) || readFileSync(pidFile, "utf8").trim() === "")
      await new Promise((r) => setTimeout(r, 5))
    const pid = Number(readFileSync(pidFile, "utf8"))
    controller.abort()
    expect(await first).not.toMatchObject({ _tag: "Success" })
    expect(await gone(pid)).toBe(true)
    const second = await Promise.race([
      Effect.runPromise(Effect.result(solveDeck(deck)).pipe(Effect.provide(ToolsLive))),
      new Promise<"stuck">((done) => setTimeout(() => done("stuck"), 30_000)),
    ])
    expect(second === "stuck" ? second : Result.isSuccess(second) ? "ok" : second.failure).toBe(
      "ok",
    )
  }, 60_000)
})
