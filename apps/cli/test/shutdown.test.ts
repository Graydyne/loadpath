import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

// A host told to stop (a signal, or an MCP client closing stdin) cancels its run and waits for
// the solver and mesher to die before it exits: none may outlive it, as a zombie ccx once did.

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
const SETUP = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.StructWithRest(Schema.Struct({ cmd: Schema.String }), [
        Schema.Record(Schema.String, Schema.Unknown),
      ]),
    ),
  ),
)(readFileSync(join(import.meta.dirname, "fixtures", "bracket.json"), "utf8")).filter(
  (s) => s.cmd !== "geometry.import" && s.cmd !== "study.run" && s.cmd !== "mesh.set",
)

/** A JSON-RPC frame from the MCP server: a reply carries the id it answers. */
const readFrame = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.StructWithRest(Schema.Struct({ id: Schema.optional(Schema.Finite) }), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ),
)

/**
 * Direct children of `pid` with their command lines (the tools: ccx, the Gmsh helper). From ps, not
 * `pgrep -lf`, which prints the command line on macOS but only the program's name on Linux.
 */
const childrenOf = (pid: number): { pid: number; command: string }[] =>
  execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,args="], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  })
    .split("\n")
    .flatMap((line) => {
      const [, child, parent, command = ""] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? []
      return Number(parent) === pid ? [{ pid: Number(child), command }] : []
    })

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Poll until a child whose command matches appears; every child seen is recorded in `seen`. */
const waitForChild = async (
  cli: ChildProcessWithoutNullStreams,
  match: RegExp,
  seen: Set<number>,
): Promise<void> => {
  for (let i = 0; i < 1200; i++) {
    const children = childrenOf(cli.pid ?? 0)
    for (const c of children) seen.add(c.pid)
    if (children.some((c) => match.test(c.command))) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`no child matching ${match} appeared`)
}

const exited = (cli: ChildProcessWithoutNullStreams) =>
  new Promise<number | null>((done) => cli.on("exit", (code) => done(code)))

const expectAllDead = async (pids: Set<number>) => {
  expect(pids.size).toBeGreaterThan(0)
  // Orphans are reaped by init; give it a moment, then nothing may be left.
  for (let i = 0; i < 20 && [...pids].some(alive); i++) await new Promise((r) => setTimeout(r, 100))
  expect([...pids].filter(alive)).toEqual([])
}

describe("stopping a host mid-run leaves no tool process behind", () => {
  it("loadpath run: SIGTERM while solving cancels the run and kills ccx", async () => {
    const dir = tempDir("loadpath-shutdown-")
    const script = join(dir, "slow.json")
    writeFileSync(
      script,
      JSON.stringify([
        { cmd: "geometry.import", path: join(EXAMPLES, "l-bracket.step") },
        ...SETUP,
        { cmd: "mesh.set", size: "1.5 mm" },
        { cmd: "study.run" },
      ]),
    )
    const cli = spawn(process.execPath, [BIN, "run", script, "--human"], { stdio: "pipe" })
    let stderr = ""
    cli.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()))
    const done = exited(cli)
    const seen = new Set<number>()
    await waitForChild(cli, /ccx/, seen)
    cli.kill("SIGTERM")
    const code = await done
    expect(stderr).toContain("loadpath: cancelling the run")
    expect(stderr).toContain("RunCancelled")
    expect(code).toBe(1)
    await expectAllDead(seen)
  }, 300_000)

  it("loadpath mcp: the client closing stdin mid-mesh cancels the run and kills the mesher", async () => {
    const dir = tempDir("loadpath-shutdown-mcp-")
    const cli = spawn(
      process.execPath,
      [BIN, "mcp", "--headless", "--workdir", dir, "--wait", "1"],
      {
        stdio: "pipe",
      },
    )
    const done = exited(cli)
    let buffer = ""
    const replies = new Map<number, (reply: unknown) => void>()
    cli.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString()
      let newline = buffer.indexOf("\n")
      while (newline >= 0) {
        const message = readFrame(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        if (message.id !== undefined) replies.get(message.id)?.(message)
        newline = buffer.indexOf("\n")
      }
    })
    let next = 1
    const request = (method: string, params: unknown) =>
      new Promise<unknown>((resolve) => {
        const id = next++
        replies.set(id, resolve)
        cli.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
      })
    const call = (name: string, args: unknown) => request("tools/call", { name, arguments: args })

    await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "shutdown-test", version: "0" },
    })
    cli.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)
    await call("geometry_import", { path: join(EXAMPLES, "l-bracket.step") })
    await call("study_apply", { commands: [...SETUP, { cmd: "mesh.set", size: "0.5 mm" }] })
    void call("study_run", {})
    const seen = new Set<number>()
    await waitForChild(cli, /mesh_step/, seen)
    const closedAt = Date.now()
    cli.stdin.end()
    expect(await done).toBe(0)
    // Cancelled, not finished: meshing and solving at 0.5 mm take minutes.
    expect(Date.now() - closedAt).toBeLessThan(15_000)
    await expectAllDead(seen)
  }, 300_000)
})
