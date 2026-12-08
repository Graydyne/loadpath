import { Result } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  type CommandJson,
  type CommandName,
  type CommandValue,
  type HistoryMove,
  type LoadpathError,
  type ProbeResult,
  type RunAnswered,
  commandClient,
  commandInput,
  loadpathError,
} from "../src/index"

const author = { kind: "agent", name: "Claude" } as const

const reply = (value: unknown) =>
  commandClient(() => Promise.resolve(Result.succeed(value)), author)

describe("CommandClient.run", () => {
  it("types its output by the command name", () => {
    const client = commandClient(() => Promise.resolve(Result.succeed(null)), author)
    // Type-level only: compiled, never called.
    const types = () => {
      expectTypeOf(client.run({ cmd: "study.run" })).resolves.toEqualTypeOf<
        Result.Result<RunAnswered, LoadpathError>
      >()
      expectTypeOf(client.run({ cmd: "results.probe", at: [0, 0, 0] })).resolves.toEqualTypeOf<
        Result.Result<ProbeResult, LoadpathError>
      >()
      expectTypeOf(client.run({ cmd: "history.redo" })).resolves.toEqualTypeOf<
        Result.Result<HistoryMove, LoadpathError>
      >()
      // A command of any name answers the union of every command's value.
      const anyCommand = (command: CommandJson) => client.run(command)
      expectTypeOf(anyCommand).returns.resolves.toEqualTypeOf<
        Result.Result<CommandValue<CommandName>, LoadpathError>
      >()
      // @ts-expect-error: not a command
      void client.run({ cmd: "study.frobnicate" })
      // @ts-expect-error: a probe needs a point or a target
      void client.run({ cmd: "results.probe" })
    }
    expectTypeOf(types).toBeFunction()
  })

  it("decodes the value with the command's schema, once, at the transport", async () => {
    const ok = await reply({ cancelled: "run" }).run({ cmd: "study.cancel" })
    expect(Result.getOrNull(ok)).toEqual({ cancelled: "run" })
    const wrong = await reply({ cancelled: 3 }).run({ cmd: "study.cancel" })
    expect(Result.isFailure(wrong) && wrong.failure._tag).toBe("UnexpectedResult")
  })

  it("passes the session's errors through unchanged", async () => {
    const error = loadpathError("Busy", "A run is in progress.", "Wait for it.")
    const client = commandClient(() => Promise.resolve(Result.fail(error)), author)
    const failed = await client.run({ cmd: "study.check" })
    expect(Result.isFailure(failed) && failed.failure).toBe(error)
  })
})

describe("commandInput", () => {
  it("checks outside input the way the session does", () => {
    const ok = commandInput("load.add", {
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })
    expect(Result.getOrNull(ok)).toMatchObject({ cmd: "load.add", value: "500 N" })
    const bad = commandInput("load.add", { kind: "force", target: "face.top", value: 500 })
    expect(Result.isFailure(bad) && bad.failure._tag).toBe("InvalidCommand")
  })
})
