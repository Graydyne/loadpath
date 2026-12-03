import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { viewportTokensCss } from "../src/tokens"

describe("tokens.css", () => {
  it("is what scripts/generate-tokens.ts writes from VIEWPORT_TOKENS", () => {
    expect(
      readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8"),
      "tokens.css is stale: run node packages/viewport/scripts/generate-tokens.ts",
    ).toBe(viewportTokensCss())
  })
})
