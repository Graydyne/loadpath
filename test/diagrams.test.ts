import { existsSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { drawAll } from "../scripts/diagrams.ts"

// The README's diagrams are SVGs that pele draws from docs/diagrams/*.mmd. They are committed,
// because GitHub runs no script in a README, so each must still be what its source draws.

const ROOT = join(import.meta.dirname, "..")
const DRAWN = [...drawAll()]

describe("the README's diagrams", () => {
  it("finds them", () => {
    expect(DRAWN.map(([file]) => relative(ROOT, file))).toEqual(
      expect.arrayContaining([
        "docs/images/how-it-works-dark.svg",
        "docs/images/how-it-works-light.svg",
      ]),
    )
  })

  it.each(DRAWN.map(([file, svg]) => [relative(ROOT, file), file, svg]))(
    "%s is what its .mmd draws (run `bun run diagrams`)",
    (_, file, svg) => {
      expect(existsSync(file), "not drawn yet").toBe(true)
      expect(readFileSync(file, "utf8")).toBe(svg)
    },
  )
})
