import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunAnswered, SessionEvent } from "@loadpath/contracts"
import { resolveTools } from "@loadpath/tools"
import { describe, expect, it } from "vitest"
import { type ToolPaths, createSession } from "../src/session.ts"
import { claude, example, fail, maya, ok, tempDir } from "./helpers.ts"

/*
 * The session owns attaching to a job: an identical request, or results.summary during a run,
 * waits for the job in progress and answers with how it ended.
 */

const ready = async (scratchDir = tempDir("loadpath-jobs-scratch-"), tools: ToolPaths = {}) => {
  const session = createSession({ workDir: tempDir(), scratchDir, tools })
  const events: SessionEvent[] = []
  session.subscribe((e) => events.push(e))
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    ],
  })
  return { session, events }
}

const started = (events: SessionEvent[]) =>
  new Promise<void>((done) => {
    const poll = setInterval(() => {
      if (events.some((e) => e.type === "run.progress")) {
        clearInterval(poll)
        done()
      }
    }, 5)
  })

describe("attaching to a job", () => {
  it("answers a second study.run sent during a run with that run's result, solving once", async () => {
    const { session, events } = await ready()
    const first = session.execute({ cmd: "study.run" }, maya)
    await started(events)
    const second = await ok(session, { cmd: "study.run" }, claude)
    expect(await first).toMatchObject({ ok: true, value: second.value })
    expect(events.filter((e) => e.type === "run.finished")).toHaveLength(1)
  }, 300_000)

  it("answers results.summary after a cancelled run with RunCancelled, naming who cancelled", async () => {
    const { session, events } = await ready()
    await ok(session, { cmd: "mesh.set", size: "1.5 mm" })
    const run = session.execute({ cmd: "study.run" }, maya)
    await started(events)
    await ok(session, { cmd: "study.cancel" }, claude)
    // The cancel answers once the run has stopped.
    expect(session.snapshot().run).toEqual({ state: "idle" })
    expect(await run).toMatchObject({ ok: false, error: { code: "RunCancelled" } })
    const summary = await fail(session, { cmd: "results.summary" }, claude)
    expect(summary.code).toBe("RunCancelled")
    expect(summary.message).toContain("by Claude")
  }, 300_000)
})

/** This machine's Python and ccx behind wrappers that log every start. */
const loggedTools = () => {
  const bin = tempDir("loadpath-jobs-tools-")
  const log = join(bin, "starts.log")
  writeFileSync(log, "")
  const found = resolveTools()
  const wrap = (name: string, real: string | null) => {
    const path = join(bin, name)
    writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> "${log}"\nexec "${real}" "$@"\n`, {
      mode: 0o755,
    })
    return path
  }
  return {
    tools: { python: wrap("python", found.python), ccx: wrap("ccx", found.ccx) },
    starts: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== ""),
    clear: () => writeFileSync(log, ""),
  }
}

/** The run folders among a scratch folder's entries. */
const runs = (names: string[]) => names.filter((name) => name.startsWith("run-"))

describe("running a study that is up to date", () => {
  it("answers from this session's own run without starting a tool", async () => {
    // Asking the tools their versions starts Python, which on a loaded machine outlasts an agent's
    // wait: the reply said "still running" with nothing running.
    const logged = loggedTools()
    const { session } = await ready(undefined, logged.tools)
    const first = await ok(session, { cmd: "study.run" }, claude)
    expect((first.value as RunAnswered).outcome).toBe("solved")
    logged.clear()
    const again = await ok(session, { cmd: "study.run" }, claude)
    expect((again.value as RunAnswered).outcome).toBe("alreadyFresh")
    expect(logged.starts()).toEqual([])
  }, 300_000)

  it("answers study.run again with the same summary, solving nothing", async () => {
    const scratch = tempDir("loadpath-jobs-scratch-")
    const { session, events } = await ready(scratch)
    const first = await ok(session, { cmd: "study.run" }, claude)
    // Every solve gets its own scratch folder, where ccx writes its deck.
    const folders = readdirSync(scratch).toSorted()
    const seen = events.length
    const again = await ok(session, { cmd: "study.run" }, claude)
    // Answered explicitly from the kept results: no job, no events, never a silent ok.
    expect(again.value).toEqual({ ...(first.value as RunAnswered), outcome: "alreadyFresh" })
    expect((first.value as RunAnswered).outcome).toBe("solved")
    expect(again.events).toEqual([])
    expect(events).toHaveLength(seen)
    expect(readdirSync(scratch).toSorted()).toEqual(folders)

    // A changed study solves again, in a new folder; the older run's folder goes, so a long
    // session keeps one run's files, not every run's.
    await ok(session, { cmd: "mesh.set", size: "6 mm" }, claude)
    const changed = await ok(session, { cmd: "study.run" }, claude)
    expect(changed.events.some((e) => e.type === "run.finished")).toBe(true)
    const now = runs(readdirSync(scratch))
    expect(now).toHaveLength(1)
    expect(runs(folders)).toHaveLength(1)
    expect(now).not.toEqual(runs(folders))
  }, 300_000)
})
