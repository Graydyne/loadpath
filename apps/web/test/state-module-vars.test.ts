import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// State-machine audit #4 and #8: a timer guessed whether the agent was working, and two loads
// shared one error, because state lived in module variables and loose flags beside the stores,
// where no type ties them together. State belongs in the store as a union with one reducer
// (state/run.ts, state/scene-load.ts). This list may only shrink.
const KNOWN = [
  "session-store.ts: client",
  "session-store.ts: refreshing",
  "session-store.ts: refreshAgain",
  "session-store.ts: focusSeq",
  "session-store.ts: eventSeq",
  "session-store.ts: lastPersonInput",
  "ui-store.ts: probeSeq",
]

const DIR = join(import.meta.dirname, "../src/state")

describe("src/state", () => {
  it("adds no module-scope `let`: new state goes in a store, as a union with a reducer", () => {
    const found = readdirSync(DIR)
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) =>
        [...readFileSync(join(DIR, f), "utf8").matchAll(/^(?:export )?let (\w+)/gm)].map(
          (m) => `${f}: ${m[1]}`,
        ),
      )
    expect(found.filter((v) => !KNOWN.includes(v))).toEqual([])
    // A variable that went away comes off the list, so it can't come back unnoticed.
    expect(KNOWN.filter((v) => !found.includes(v))).toEqual([])
  })

  // A bare timer outlives the study it was set for: it fired in the tab shown next.
  it("sets timers only through lib/timers, whose owner ends them", () => {
    const bare = readdirSync(DIR).filter((f) =>
      /\b(?:setTimeout|setInterval)\(/.test(readFileSync(join(DIR, f), "utf8")),
    )
    expect(bare).toEqual([])
  })
})
