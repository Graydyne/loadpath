import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { errnoCode } from "../src/index.ts"

describe("errnoCode", () => {
  it("reads a system error's code", () => {
    const missing = (() => {
      try {
        readFileSync(join(import.meta.dirname, "no-such-file"))
      } catch (error) {
        return error
      }
    })()
    expect(errnoCode(missing)).toBe("ENOENT")
  })

  it("is undefined for anything that carries no string code", () => {
    expect(errnoCode(new Error("plain"))).toBeUndefined()
    expect(errnoCode({ code: "ENOENT" })).toBeUndefined()
    expect(errnoCode(Object.assign(new Error("numeric"), { code: 2 }))).toBeUndefined()
    expect(errnoCode("ENOENT")).toBeUndefined()
  })
})
