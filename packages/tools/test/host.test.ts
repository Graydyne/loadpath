import { execFileSync, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const FIXTURE = join(import.meta.dirname, "fixtures", "host-main.ts")
const SCOPE_FIXTURE = join(import.meta.dirname, "fixtures", "host-scope.ts")

/** Live processes whose command line carries `marker`. */
const alive = (marker: string): string[] =>
  execFileSync("ps", ["-A", "-o", "pid=,stat=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(`sleep ${marker}`) && !line.includes("ps -A"))

/** Start the fixture host, wait for its tool, stop it with `signal`; its exit code. */
const stopHost = async (mode: string, marker: string, signal: NodeJS.Signals) => {
  const host = spawn(process.execPath, [FIXTURE, mode, marker], { stdio: "pipe" })
  const exited = new Promise<number | null>((done) => host.on("exit", (code) => done(code)))
  for (let i = 0; i < 200 && alive(marker).length === 0; i++)
    await new Promise((r) => setTimeout(r, 50))
  expect(alive(marker)).toHaveLength(1)
  host.kill(signal)
  return exited
}

describe("runHost", () => {
  it("runs the stop actions on SIGTERM, so the tool is gone and main's code stands", async () => {
    const marker = `29.${process.pid}3`
    expect(await stopHost("cooperative", marker, "SIGTERM")).toBe(0)
    expect(alive(marker)).toEqual([])
  }, 30_000)

  it("stops on SIGHUP too (a closed terminal)", async () => {
    const marker = `29.${process.pid}4`
    expect(await stopHost("cooperative", marker, "SIGHUP")).toBe(0)
    expect(alive(marker)).toEqual([])
  }, 30_000)

  it("closes its scope when main finishes: a temp folder held there is gone", () => {
    const out = execFileSync(process.execPath, [SCOPE_FIXTURE, "finish"], { encoding: "utf8" })
    const dir = out.trim()
    expect(dir).toContain("loadpath-host-test-")
    expect(existsSync(dir)).toBe(false)
  }, 30_000)

  it("closes its scope when it is stopped: a temp folder held there is gone", async () => {
    const host = spawn(process.execPath, [SCOPE_FIXTURE, "wait"], { stdio: "pipe" })
    const exited = new Promise<number | null>((done) => host.on("exit", (code) => done(code)))
    const dir = await new Promise<string>((done) =>
      host.stdout.once("data", (chunk: Buffer) => done(chunk.toString().trim())),
    )
    expect(existsSync(dir)).toBe(true)
    host.kill("SIGTERM")
    expect(await exited).toBe(0)
    expect(existsSync(dir)).toBe(false)
  }, 30_000)

  it("kills a tool its host never stopped once the grace runs out, exiting 128 + signal", async () => {
    const marker = `29.${process.pid}5`
    expect(await stopHost("stubborn", marker, "SIGTERM")).toBe(143)
    expect(alive(marker)).toEqual([])
  }, 30_000)
})
