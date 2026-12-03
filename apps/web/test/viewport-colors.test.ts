import { readFileSync } from "node:fs"
import { VIEWPORT_TOKENS } from "@loadpath/viewport"
import { describe, expect, it } from "vitest"

// The viewport's colours come from @loadpath/viewport tokens.ts (CSS generated from it). The
// agent highlight is the one colour that is also an app token, so the two must stay equal.
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")

describe.each(["dark", "light"] as const)("viewport colours in %s", (theme) => {
  it("highlight the agent's faces in the app's --agent", () => {
    const start = css.indexOf(`[data-theme="${theme}"] {`)
    const agent = /--agent:\s*(#[0-9a-f]{6});/i.exec(css.slice(start, css.indexOf("\n}", start)))
    expect(VIEWPORT_TOKENS[theme].agent).toBe(agent?.[1])
  })
})
