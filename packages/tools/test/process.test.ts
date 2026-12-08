import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { it } from "@effect/vitest"
import { Data, Effect, Fiber } from "effect"
import { describe, expect } from "vitest"
import { ProcessLayer, runProcess } from "../src/index.ts"

class TooSlow extends Data.TaggedError("TooSlow")<{ readonly printed: string }> {}

const slow = { after: "10 seconds", onTimeout: () => new TooSlow({ printed: "" }) } as const

/** Live processes whose command line carries `marker` (no zombie or orphan may remain). */
const alive = (marker: string): string[] =>
  execFileSync("ps", ["-A", "-o", "pid=,stat=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes(marker) && !line.includes("ps -A"))

/** A tool that prints, then sleeps; `marker` is its unique sleep time, so ps can find it. */
const sleeper = (marker: string) => ({
  command: "/bin/sh",
  args: ["-c", `echo started; exec sleep ${marker}`],
  cwd: tmpdir(),
})

describe("runProcess", () => {
  it.effect("passes stdin, env and cwd, and collects both streams and the exit code", () =>
    Effect.gen(function* () {
      const out = yield* runProcess(
        {
          command: "/bin/sh",
          args: ["-c", 'read line; echo "$line $GREETING $(pwd)"; echo oops >&2; exit 3'],
          cwd: "/",
          env: { GREETING: "hello" },
          stdin: "ping\n",
        },
        slow,
      )
      expect(out).toEqual({ stdout: "ping hello /\n", stderr: "oops\n", exitCode: 3 })
    }).pipe(Effect.provide(ProcessLayer)),
  )

  it.effect("fails with ProcessNotStarted when the tool does not exist", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        runProcess({ command: "/no/such/tool", args: [], cwd: tmpdir() }, slow),
      )
      expect(error._tag).toBe("ProcessNotStarted")
    }).pipe(Effect.provide(ProcessLayer)),
  )

  it.live(
    "maps the deadline to the caller's error, with what was printed, and kills the tool",
    () =>
      Effect.gen(function* () {
        const marker = `29.${process.pid}1`
        const error = yield* Effect.flip(
          runProcess(sleeper(marker), {
            after: "300 millis",
            onTimeout: (printed) => new TooSlow({ printed: printed.stdout }),
          }),
        )
        expect(error).toEqual(new TooSlow({ printed: "started\n" }))
        expect(alive(marker)).toEqual([])
      }).pipe(Effect.provide(ProcessLayer)),
  )

  it.live("kills the tool when the fiber is interrupted", () =>
    Effect.gen(function* () {
      const marker = `29.${process.pid}2`
      const fiber = yield* Effect.forkChild(runProcess(sleeper(marker), slow))
      yield* Effect.sleep("300 millis")
      expect(alive(marker)).toHaveLength(1)
      yield* Fiber.interrupt(fiber)
      expect(alive(marker)).toEqual([])
    }).pipe(Effect.provide(ProcessLayer)),
  )
})
