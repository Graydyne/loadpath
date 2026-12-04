import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { TOOLS } from "../src/index.ts"

const readme = readFileSync(fileURLToPath(new URL("../../../README.md", import.meta.url)), "utf8")

describe("README", () => {
  it("states the real number of MCP tools", () => {
    const stated = /MCP server with (\d+) tools/.exec(readme)?.[1]
    expect(Number(stated)).toBe(TOOLS.length)
  })
})
