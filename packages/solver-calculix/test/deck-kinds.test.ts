import { describe, expect, it } from "vitest"
import { compileConstraints } from "../src/constraints.ts"
import { writeDeck } from "../src/deck.ts"
import { compileLoads } from "../src/loads.ts"
import type { Load, Support } from "../src/index.ts"
import { oneTet } from "./one-tet.ts"

/*
 * The deck every load and support kind writes, held byte for byte: refactors of the deck writer
 * must leave existing studies' decks unchanged (and with them the benchmark pins). The expected
 * file was written by the deck writer before it was split into one part per kind.
 */

const mesh = oneTet({ 4: [0, 0, -0.1], 5: [0.1, 0.1, 0] })
const supports: Support[] = [
  { kind: "fixed", nodes: [0, 6] },
  { kind: "sliding", nodes: [1, 4, 6], normal: [0, 0, 2] },
  { kind: "pinned", nodes: [2, 3, 9], axis: { origin: [0, 0, 0], direction: [1, 1, 0] } },
]
const loads: Load[] = [
  { kind: "faceForce", faces: [[0, 2]], total: [0, -50, 10] },
  { kind: "pressure", faces: [[0, 3]], value: 1.5 },
  { kind: "gravity", accel: [0, 0, -9810] },
  { kind: "gravity", accel: [100, 0, 0] },
  {
    kind: "remote",
    faces: [[0, 4]],
    total: [5, 6, 7],
    point: [2, 2, 2],
    moment: [10, 0, 0],
  },
  {
    kind: "bearing",
    faces: [[0, 3]],
    total: [100, 0, 0],
    axis: { origin: [0, 0.5, 0.5], direction: [0, 0, 1] },
  },
]
const material = { E: 210_000, nu: 0.3, density: 7.85e-9 }

describe("the deck of every kind", () => {
  it("is the deck the writer wrote before it was split into parts", async () => {
    const compiled = compileLoads(mesh, loads, material.density)
    if ("problem" in compiled) throw new Error(`load problem: ${compiled.problem.kind}`)
    const deck = writeDeck({
      mesh,
      material,
      constraints: compileConstraints(mesh, supports),
      loads: compiled,
      reactionSets: [
        [0, 6],
        [1, 4],
        [2, 3, 9],
      ],
      solver: "pastix",
    })
    await expect(deck).toMatchFileSnapshot("./deck-kinds.inp")
  })
})
