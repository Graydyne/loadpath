import { describe, expect, it } from "vitest"
import { type Privacy, redact } from "../src/redact.ts"

/*
 * The one boundary a draft issue passes before it can become a link or a file: no home path, no
 * user name, no token file contents, in any of the spellings a log or a JSON string uses.
 */

const mac: Privacy = {
  home: "/Users/maya",
  user: "maya",
  secrets: ['{"port":7878,"token":"9f2c4e1d8a7b6c5d4e3f2a1b0c9d8e7f","pid":42}\n'],
}
const windows: Privacy = { home: "C:\\Users\\Maya Lin", user: "Maya Lin", secrets: [] }

describe("redact", () => {
  it("writes the home folder as ~", () => {
    expect(redact("could not read /Users/maya/parts/bracket.step", mac)).toBe(
      "could not read ~/parts/bracket.step",
    )
  })

  it("catches the home folder escaped in JSON, with forward slashes and in a file URL", () => {
    const text = [
      '{"path":"C:\\\\Users\\\\Maya Lin\\\\parts\\\\a.step"}',
      "C:/Users/Maya Lin/parts/a.step",
      "file:///C:/Users/Maya%20Lin/parts/a.step",
    ].join("\n")
    const out = redact(text, windows)
    expect(out).not.toMatch(/Maya/i)
    expect(out).toContain('{"path":"~\\\\parts\\\\a.step"}')
    expect(out).toContain("~/parts/a.step")
  })

  it("removes the user name as a word, in any case, outside paths too", () => {
    expect(redact("Maya ran it; owner MAYA; mayapple stays", mac)).toBe(
      "<user> ran it; owner <user>; mayapple stays",
    )
  })

  it("removes the token file's contents and the token inside it", () => {
    const out = redact(
      'Authorization: Bearer 9f2c4e1d8a7b6c5d4e3f2a1b0c9d8e7f\n{"port":7878,"token":"9f2c4e1d8a7b6c5d4e3f2a1b0c9d8e7f","pid":42}\n',
      mac,
    )
    expect(out).not.toContain("9f2c4e1d8a7b6c5d4e3f2a1b0c9d8e7f")
    expect(out).toContain("<redacted>")
  })

  it("leaves text alone when the host has nothing private (the browser demo)", () => {
    expect(redact("the solver failed at /tmp/x", { home: "", user: "", secrets: [] })).toBe(
      "the solver failed at /tmp/x",
    )
  })
})
