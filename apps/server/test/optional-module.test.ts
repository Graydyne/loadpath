import { describe, expect, it } from "vitest"
import { MissingModule, importOptional } from "../src/optional-module.ts"

/* A dependency a build leaves out is a typed refusal; any other failure stays an error. */
describe("importOptional", () => {
  it("loads a module that is there", async () => {
    const path = await importOptional("node:path", () => import("node:path"))
    expect(path.join("a", "b")).toBe("a/b")
  })

  it("says MissingModule when the module itself is not installed", async () => {
    const absent = "loadpath-absent-module"
    await expect(importOptional(absent, () => import(absent))).rejects.toEqual(
      new MissingModule(absent),
    )
  })

  it("keeps any other failure, a missing module inside it included", async () => {
    const inner = Object.assign(new Error("Cannot find package 'something-else'"), {
      code: "ERR_MODULE_NOT_FOUND",
    })
    await expect(importOptional("playwright-core", () => Promise.reject(inner))).rejects.toBe(inner)
    const broken = new SyntaxError("Unexpected token")
    await expect(importOptional("playwright-core", () => Promise.reject(broken))).rejects.toBe(
      broken,
    )
  })
})
