import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { toolsFor } from "../src/index.ts"

const readme = readFileSync(fileURLToPath(new URL("../../../README.md", import.meta.url)), "utf8")

describe("README", () => {
  it("states the real number of MCP tools, with the app and without it", () => {
    const stated = /MCP server with (\d+) tools \((\d+) without the app\)/.exec(readme)
    expect(Number(stated?.[1])).toBe(toolsFor("bridged").length)
    expect(Number(stated?.[2])).toBe(toolsFor("headless").length)
  })
})
