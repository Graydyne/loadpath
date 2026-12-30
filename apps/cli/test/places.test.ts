import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { COMMANDS } from "../src/main.ts"
import { PLACES } from "../src/place.ts"

/*
 * No command is silently headless. A command that opens a study does it through place.ts, which
 * prefers the app and says so when it does not; one that stays out of the app has a written
 * reason, which its output gives.
 */

const SRC = join(import.meta.dirname, "..", "src")
const files = [
  ...readdirSync(SRC).filter((f) => f.endsWith(".ts")),
  ...readdirSync(join(SRC, "commands")).map((f) => join("commands", f)),
].map((name) => ({ name, text: readFileSync(join(SRC, name), "utf8") }))

describe("where each command's study runs", () => {
  it("is written down for every command, with a reason when it is not the app", () => {
    expect(Object.keys(PLACES).toSorted()).toEqual(Object.keys(COMMANDS).toSorted())
    for (const [name, place] of Object.entries(PLACES))
      if (place.kind !== "app") expect(place.why.length, name).toBeGreaterThan(10)
  })

  it("is asked for under the command's own name, by every command that opens a study", () => {
    const opened = files
      .filter((f) => f.name.startsWith("commands"))
      .flatMap((f) => [...f.text.matchAll(/^ +command: "([a-z-]+)",$/gm)].map((m) => m[1] ?? ""))
    const opens = Object.entries(PLACES).filter(([, place]) => place.kind !== "none")
    expect(opened).toHaveLength(opens.length)
    expect(new Set(opened)).toEqual(new Set(opens.map(([name]) => name)))
  })

  it("is decided in one place: no other file makes a session", () => {
    const making =
      /\b(hostedSession|hostedWorkspace|(create|make)(Session|Workspace)|(session|workspace)Scoped)\(/
    expect(
      files
        .filter((f) => making.test(f.text))
        .map((f) => f.name)
        .toSorted(),
      "Open the study with newStudy or openStudy (place.ts), which use the app when there is one.",
    ).toEqual(
      // study.ts holds the makers; `mcp` and `serve` are the "none" entries that own a session.
      [join("commands", "mcp.ts"), join("commands", "serve.ts"), "place.ts", "study.ts"].toSorted(),
    )
  })
})
