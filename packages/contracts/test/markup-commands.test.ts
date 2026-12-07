import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { type Command, decodeCommand } from "../src"

/*
 * Review notes at the command boundary: what a note can be put on decodes to one kind of place,
 * a reject cannot be sent without a reason, and a note always says something.
 */

const decoded = (input: unknown): Command => {
  const result = decodeCommand(input)
  if (Result.isFailure(result)) throw new Error(result.failure.message)
  return result.success
}

const on = (value: unknown) => {
  const command = decoded({ cmd: "markup.add", text: "Look here", on: value })
  if (command.cmd !== "markup.add") throw new Error("not markup.add")
  return command.on
}

describe("markup.add", () => {
  it("takes a spot of the results, an item, a point or a selector, each as itself", () => {
    expect(on("weakest")).toBe("weakest")
    expect(on("max")).toBe("max")
    expect(on("load-1")).toBe("load-1")
    expect(on([1, 2, 3])).toEqual([1, 2, 3])
    expect(on("hole1")).toMatchObject({ by: "name", name: "hole1" })
    expect(on({ query: { kind: "hole" } })).toMatchObject({ by: "query" })
  })

  it("trims the note and refuses one that says nothing", () => {
    const command = decoded({ cmd: "markup.add", text: "  Check the fillet  ", on: "hole1" })
    expect(command.cmd === "markup.add" && command.text).toBe("Check the fillet")
    const empty = decodeCommand({ cmd: "markup.add", text: "   ", on: "hole1" })
    expect(Result.isFailure(empty) && empty.failure._tag).toBe("InvalidCommand")
  })
})

describe("markup.reject", () => {
  it("needs a reason; resolve and reopen need none", () => {
    const bare = decodeCommand({ cmd: "markup.reject", id: "note-1" })
    expect(Result.isFailure(bare) && bare.failure.message).toMatch(/reason/)
    const blank = decodeCommand({ cmd: "markup.reject", id: "note-1", reason: " " })
    expect(Result.isFailure(blank)).toBe(true)
    expect(decoded({ cmd: "markup.reject", id: "note-1", reason: "Out of scope" })).toMatchObject({
      reason: "Out of scope",
    })
    expect(decoded({ cmd: "markup.resolve", id: "note-1" }).cmd).toBe("markup.resolve")
    expect(decoded({ cmd: "markup.reopen", id: "note-1" }).cmd).toBe("markup.reopen")
  })

  it("names note ids as they look", () => {
    const wrong = decodeCommand({ cmd: "markup.resolve", id: "load-1" })
    expect(Result.isFailure(wrong) && wrong.failure.message).toMatch(/note-1/)
  })
})
