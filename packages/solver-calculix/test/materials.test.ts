import { describe, expect, it } from "vitest"
import { writeDeck } from "../src/deck.ts"
import { compileLoads } from "../src/loads.ts"
import { densityOf } from "../src/materials.ts"
import { validate } from "../src/solve.ts"
import type { SolveRequest, SolverMaterials, SolverMesh } from "../src/types.ts"
import { oneTet } from "./one-tet.ts"

/*
 * A material per element (assemblies spec 01): one material writes today's cards, two write a
 * section each covering every element once, and the request is checked at the boundary.
 */

const steel = { E: 200_000, nu: 0.3, density: 7.85e-9 }
const aluminium = { E: 70_000, nu: 0.3, density: 2.7e-9 }

/** Two copies of the unit tet, the second shifted 2 mm along X (they share no node). */
const twoTets = (): SolverMesh => {
  const one = oneTet()
  const shifted = one.nodes.map((v, i) => (i % 3 === 0 ? v + 2 : v))
  return {
    nodes: Float64Array.from([...one.nodes, ...shifted]),
    elements: Uint32Array.from([...one.elements, ...one.elements.map((n) => n + 10)]),
  }
}

const deckOf = (materials: SolverMaterials): readonly string[] =>
  writeDeck({
    mesh: twoTets(),
    materials,
    constraints: { spc: [], equations: [], rows: [] },
    loads: {
      nodalForces: new Map(),
      gravity: undefined,
      equivalentNodalForces: new Map(),
      appliedTotal: [0, 0, 0],
    },
    reactionSets: [],
    solver: "spooles",
    parts: [],
  }).split("\n")

const bimetal: SolverMaterials = {
  table: [steel, aluminium],
  ofElement: Uint16Array.from([0, 1]),
}

const request = (materials: SolverMaterials): SolveRequest => ({
  mesh: twoTets(),
  materials,
  supports: [],
  ties: [],
  contacts: [],
  connectors: [],
  loads: [],
  workDir: "/nowhere",
})

describe("materials in the deck", () => {
  it("writes one material as it always has: MAT on every element", () => {
    const deck = deckOf({ all: steel })
    const at = deck.indexOf("*MATERIAL, NAME=MAT")
    expect(deck.slice(at, at + 5)).toEqual([
      "*MATERIAL, NAME=MAT",
      "*ELASTIC",
      "2.00000000000e+5, 3.00000000000e-1",
      "*DENSITY",
      "7.85000000000e-9",
    ])
    expect(deck).toContain("*SOLID SECTION, ELSET=EALL, MATERIAL=MAT")
  })

  it("writes two materials as a set, a material and a section each, every element once", () => {
    const deck = deckOf(bimetal)
    const sections = deck.filter((l) => l.startsWith("*SOLID SECTION"))
    expect(sections).toEqual([
      "*SOLID SECTION, ELSET=EM1, MATERIAL=M1",
      "*SOLID SECTION, ELSET=EM2, MATERIAL=M2",
    ])
    expect(deck[deck.indexOf("*ELSET, ELSET=EM1") + 1]).toBe("1")
    expect(deck[deck.indexOf("*ELSET, ELSET=EM2") + 1]).toBe("2")
    expect(deck[deck.indexOf("*MATERIAL, NAME=M2") + 2]).toBe("7.00000000000e+4, 3.00000000000e-1")
  })
})

describe("materials at the boundary", () => {
  it("refuses an element list that does not match the mesh", () => {
    const error = validate(request({ table: [steel, aluminium], ofElement: Uint16Array.from([0]) }))
    expect(error?.message).toContain("list 1 elements for a mesh of 2")
  })

  it("refuses an element naming a material past the table", () => {
    const error = validate(
      request({ table: [steel, aluminium], ofElement: Uint16Array.from([0, 2]) }),
    )
    expect(error?.message).toContain("past the end of the material table")
  })

  it("refuses any material out of range", () => {
    const error = validate(
      request({ table: [steel, { ...aluminium, nu: 0.5 }], ofElement: Uint16Array.from([0, 1]) }),
    )
    expect(error?.message).toContain("out of range")
  })
})

describe("gravity on two materials", () => {
  it("weighs each element with its own density", () => {
    const g: [number, number, number] = [0, 0, -9810]
    const part = { id: "gravity", acceleration: g }
    const weight = (m: SolverMaterials) =>
      compileLoads(twoTets(), [part], densityOf(m)).appliedTotal[2]
    const volume = 1 / 6
    expect(weight(bimetal)).toBeCloseTo(-9810 * volume * (steel.density + aluminium.density), 12)
    expect(weight({ all: steel })).toBeCloseTo(-9810 * volume * 2 * steel.density, 12)
  })
})
