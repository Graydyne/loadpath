import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { it } from "@effect/vitest"
import { Data, Effect, Fiber } from "effect"
import { describe, expect } from "vitest"
import { osFor } from "@loadpath/packaging/os"
import {
  MemoryLimitExceeded,
  ProcessLayer,
  ToolMemory,
  machineToolMemoryLimit,
  runProcess,
} from "../src/index.ts"

/*
 * Every tool child (the Gmsh helper, ccx) runs under a memory cap: runProcess samples the
 * footprint of its process group and kills it past the cap. A mesh that grew to 105 GB in two
 * minutes once took a machine to the edge of running out of memory; nothing stopped it.
 */

class TooSlow extends Data.TaggedError("TooSlow")<{}> {}
const slow = { after: "30 seconds", onTimeout: () => new TooSlow() } as const

/** Live processes whose command line carries `marker`. */
const alive = (marker: string): string[] =>
  execFileSync("ps", ["-A", "-o", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(marker) && !line.includes("ps -A"))

/**
 * A stand-in for a runaway mesher: allocates (and touches) 40 MB every 50 ms up to `stopMb`, then
 * holds it. `marker` makes it findable with ps.
 */
const allocator = (marker: string, stopMb: number) => ({
  command: process.execPath,
  args: [
    "-e",
    `const held = []; const marker = "${marker}"; setInterval(() => { if (held.length * 40 < ${stopMb}) held.push(Buffer.alloc(40e6, 1)) }, 50); setTimeout(() => {}, 60000)`,
  ],
  cwd: tmpdir(),
})

const MB = 1e6
const tight = { limitBytes: () => 300 * MB, sampleEvery: "100 millis" } as const

describe("runProcess under a memory cap", () => {
  it.live("kills a tool that grows past the cap, once, with the typed error and no orphan", () =>
    Effect.gen(function* () {
      const marker = `memcap-${process.pid}-1`
      const error = yield* Effect.flip(runProcess(allocator(marker, 1500), slow))
      expect(error).toBeInstanceOf(MemoryLimitExceeded)
      if (!(error instanceof MemoryLimitExceeded)) return
      expect(error.limitBytes).toBe(300 * MB)
      expect(error.footprintBytes).toBeGreaterThan(300 * MB)
      // Stopped near the cap, long before the 1.5 GB it would have taken.
      expect(error.footprintBytes).toBeLessThan(900 * MB)
      expect(error.reason).toMatch(/memory/)
      expect(alive(marker)).toEqual([])
    }).pipe(Effect.provideService(ToolMemory, tight), Effect.provide(ProcessLayer)),
  )

  it.live("leaves a tool within the cap alone", () =>
    Effect.gen(function* () {
      const out = yield* runProcess(
        {
          command: process.execPath,
          args: [
            "-e",
            "const b = Buffer.alloc(80e6, 1); setTimeout(() => console.log(b.length), 600)",
          ],
          cwd: tmpdir(),
        },
        slow,
      )
      expect(out.stdout.trim()).toBe("80000000")
    }).pipe(Effect.provideService(ToolMemory, tight), Effect.provide(ProcessLayer)),
  )

  it.live("stops sampling when the run is interrupted, and kills the tool", () =>
    Effect.gen(function* () {
      const marker = `memcap-${process.pid}-2`
      const fiber = yield* Effect.forkChild(runProcess(allocator(marker, 100), slow))
      yield* Effect.sleep("400 millis")
      expect(alive(marker)).toHaveLength(1)
      yield* Fiber.interrupt(fiber)
      expect(alive(marker)).toEqual([])
    }).pipe(Effect.provideService(ToolMemory, tight), Effect.provide(ProcessLayer)),
  )
})

const GB = 1e9
const machine = (total: number, available: number | null) =>
  osFor("darwin", {
    totalmem: () => total,
    run: () =>
      available === null
        ? { status: 1, output: "" }
        : { status: 0, output: `${Math.round((100 * available) / total)}\n` },
  })

describe("the machine's cap on a tool", () => {
  it("is three quarters of physical memory on an idle machine", () => {
    expect(machineToolMemoryLimit(machine(64 * GB, 60 * GB))).toBe(48 * GB)
  })

  it("is what is available plus a quarter of physical memory on a busy one", () => {
    expect(machineToolMemoryLimit(machine(24 * GB, 6 * GB))).toBe(12 * GB)
  })

  it("is three quarters of physical memory when the OS will not say what is available", () => {
    expect(machineToolMemoryLimit(machine(16 * GB, null))).toBe(12 * GB)
  })
})

/** This process's children still in the process table, running or unreaped; `ps` itself left out. */
const children = (): string[] =>
  execFileSync("ps", ["-A", "-o", "ppid=,stat=,comm="], { encoding: "utf8" })
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .filter(([ppid, , comm]) => ppid === String(process.pid) && comm !== "ps")
    .map(([, stat, comm]) => `${stat ?? ""} ${comm ?? ""}`)

describe("interrupting a tool while its footprint is being sampled", () => {
  // Samples back to back, so one is in flight when the run is interrupted, as on a loaded machine
  // where each takes long. Interrupting must leave no process of this one behind: not the tool,
  // not the sampler.
  const busy = { limitBytes: () => 300 * MB, sampleEvery: "1 millis" } as const

  it.live("leaves no child process, running or unreaped, once the interrupt returns", () =>
    Effect.gen(function* () {
      for (let i = 0; i < 10; i++) {
        const fiber = yield* Effect.forkChild(
          runProcess({ command: "sleep", args: ["60"], cwd: tmpdir() }, slow),
        )
        yield* Effect.sleep("150 millis")
        yield* Fiber.interrupt(fiber)
        expect(children()).toEqual([])
      }
    }).pipe(Effect.provideService(ToolMemory, busy), Effect.provide(ProcessLayer)),
  )
})
