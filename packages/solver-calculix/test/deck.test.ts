import { describe, expect, it } from "vitest"
import { writeDeck } from "../src/deck.ts"

/* The deck writer at production size: a fine mesh writes hundreds of thousands of lines. */

describe("writeDeck", () => {
  it("writes a step block of more than 200k lines without overflowing the stack", () => {
    const nodes = 100_000
    const nodalForces = new Map<number, [number, number, number]>()
    for (let n = 0; n < nodes; n++) nodalForces.set(n, [1, 2, 3])
    const deck = writeDeck({
      mesh: { nodes: new Float64Array(3 * nodes), elements: new Uint32Array(0) },
      materials: { all: { E: 69_000, nu: 0.33, density: 2.7e-9 } },
      constraints: { spc: [], equations: [], rows: [] },
      loads: {
        nodalForces,
        gravity: undefined,
        equivalentNodalForces: nodalForces,
        appliedTotal: [0, 0, 0],
      },
      // A reaction set as large as the mesh: its *NSET lines are unbounded too.
      reactionSets: [Array.from({ length: nodes }, (_, i) => i)],
      solver: "spooles",
      parts: [],
    })
    const lines = deck.split("\n")
    const cload = lines.indexOf("*CLOAD")
    expect(lines.slice(cload + 1, cload + 4)).toEqual([
      "1, 1, 1.00000000000e+0",
      "1, 2, 2.00000000000e+0",
      "1, 3, 3.00000000000e+0",
    ])
    expect(lines.length).toBeGreaterThan(400_000)
    expect(lines.at(-2)).toBe("*END STEP")
    expect(lines.at(-1)).toBe("")
  })
})
