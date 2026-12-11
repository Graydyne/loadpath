/**
 * Nonlinear static (PRD H10) at the adapter's boundary: the `*PLASTIC` and step cards, the request
 * checks, and a real CalculiX solve of a bar pulled past yield and let go, against the exact
 * answer of a uniform bar on a bilinear curve.
 *
 * Units: mm, N, MPa.
 */
import { describe, expect, it } from "vitest"
import { writeDeck } from "../src/deck.ts"
import { validate } from "../src/solve.ts"
import { solveLinearStatic, type SolveRequest } from "../src/index.ts"
import {
  coord,
  elementFacesOf,
  failureOf,
  meshPart,
  nodesOf,
  planeWithNormal,
  runLive,
} from "./fixtures.ts"
import { oneTet } from "./one-tet.ts"

const E = 200_000
const yieldStress = 250
/** Bilinear: 250 MPa at first yield, 300 MPa at 10% plastic strain (a hardening slope of 500 MPa). */
const curve = [
  { stress: yieldStress, strain: 0 },
  { stress: 300, strain: 0.1 },
] as const
const plastic = { E, nu: 0.3, density: 7.85e-9, plastic: curve }

const NO_LOADS = {
  nodalForces: new Map(),
  gravity: undefined,
  equivalentNodalForces: new Map(),
  appliedTotal: [0, 0, 0] as const,
}

const deck = (nonlinear: { largeDeformation: boolean; unload: boolean }) =>
  writeDeck({
    mesh: oneTet(),
    materials: { all: plastic },
    constraints: { spc: [], equations: [], rows: [] },
    loads: NO_LOADS,
    reactionSets: [],
    solver: "spooles",
    parts: [],
    stepping: {
      contact: false,
      nonlinear: { maxIncrement: 0.1, ...nonlinear },
      plastic: true,
    },
  }).split("\n")

describe("a plastic deck", () => {
  it("writes the curve after the elastic constants, one point a line", () => {
    const lines = deck({ largeDeformation: false, unload: false })
    const at = lines.indexOf("*PLASTIC")
    expect(lines[at - 2]).toBe("*ELASTIC")
    expect(lines.slice(at + 1, at + 3)).toEqual([
      "2.50000000000e+2, 0.00000000000e+0",
      "3.00000000000e+2, 1.00000000000e-1",
    ])
  })

  it("ramps the load in increments of at most a tenth and writes the plastic strain", () => {
    const lines = deck({ largeDeformation: false, unload: false })
    expect(lines.filter((l) => l.startsWith("*STEP"))).toEqual(["*STEP, INC=500"])
    const at = lines.indexOf("*STATIC, SOLVER=SPOOLES")
    expect(lines[at + 1]).toBe("1.00000000000e-1, 1., 1.00000000000e-5, 1.00000000000e-1")
    expect(lines).toContain("S, PEEQ, NOE")
    expect(lines).not.toContain("*CONTROLS, PARAMETERS=CONTACT")
  })

  it("asks for NLGEOM only for large deformation", () => {
    const lines = deck({ largeDeformation: true, unload: false })
    expect(lines.filter((l) => l.startsWith("*STEP"))).toEqual(["*STEP, NLGEOM, INC=500"])
  })

  it("takes every load off in a last step that writes the fields again", () => {
    const lines = deck({ largeDeformation: false, unload: true })
    const steps = lines.flatMap((l, i) => (l.startsWith("*STEP") ? [i] : []))
    expect(steps).toHaveLength(2)
    const last = lines.slice(steps[1])
    expect(last).toContain("*CLOAD, OP=NEW")
    expect(last).toContain("S, PEEQ, NOE")
    expect(last).not.toContain("*NODE PRINT, NSET=NR1, TOTALS=YES, FREQUENCY=1000")
  })
})

const request = (over: Partial<SolveRequest>): SolveRequest => ({
  mesh: oneTet(),
  materials: { all: plastic },
  supports: [],
  loads: [],
  ties: [],
  contacts: [],
  connectors: [],
  workDir: "/nowhere",
  nonlinear: { largeDeformation: false, maxIncrement: 0.1, unload: false },
  ...over,
})

describe("a plastic request at the boundary", () => {
  it("refuses a plastic curve with no stepping", () => {
    const { nonlinear: _, ...linear } = request({})
    expect(validate(linear)?.code).toBe("BadRequest")
  })

  it("refuses a softening curve and one that does not start at first yield", () => {
    const soft = { ...plastic, plastic: [curve[0], { stress: 200, strain: 0.1 }] as const }
    expect(validate(request({ materials: { all: soft } }))?.message).toMatch(/stress falls/)
    const late = { ...plastic, plastic: [{ stress: 250, strain: 0.01 }] as const }
    expect(validate(request({ materials: { all: late } }))?.message).toMatch(/zero plastic/)
  })

  it("refuses an increment that is not a share of the load", () => {
    const nonlinear = { largeDeformation: false, maxIncrement: 0, unload: false }
    expect(validate(request({ nonlinear }))?.code).toBe("BadRequest")
  })
})

describe("a bar pulled past yield and let go (real CalculiX)", () => {
  // The 100 x 10 x 10 bar of examples/cantilever.step, held by sliding supports on its root and
  // two sides so it contracts freely: the stress is uniform σ = F/A, so the plastic strain is the
  // curve's at σ, εp = (σ − 250) / 500, the stretch under load L(σ/E + εp) and the set left L·εp.
  const L = 100
  const A = 100
  const sigma = 270
  const strain = (sigma - yieldStress) / 500

  const solve = async (unload: boolean) => {
    const part = await meshPart("cantilever", 5)
    const result = await runLive(
      solveLinearStatic({
        mesh: part.mesh,
        materials: { all: plastic },
        supports: [
          {
            kind: "sliding",
            nodes: nodesOf(part, part.face(planeWithNormal([-1, 0, 0]))),
            normal: [-1, 0, 0],
          },
          {
            kind: "sliding",
            nodes: nodesOf(part, part.face(planeWithNormal([0, -1, 0]))),
            normal: [0, -1, 0],
          },
          {
            kind: "sliding",
            nodes: nodesOf(part, part.face(planeWithNormal([0, 0, -1]))),
            normal: [0, 0, -1],
          },
        ],
        loads: [
          {
            kind: "faceForce",
            faces: elementFacesOf(part, part.face(planeWithNormal([1, 0, 0]))),
            total: [sigma * A, 0, 0],
          },
        ],
        ties: [],
        contacts: [],
        connectors: [],
        workDir: part.workDir,
        nonlinear: { largeDeformation: false, maxIncrement: 0.1, unload },
      }),
    )
    const tip = nodesOf(part, part.face(planeWithNormal([1, 0, 0])))
    const meanX = (u: Float64Array) => tip.reduce((s, n) => s + (u[3 * n] ?? NaN), 0) / tip.length
    return { part, result, meanX }
  }

  it("stretches by the curve, keeps L·εp once let go, and yields everywhere alike", async () => {
    const { part, result, meanX } = await solve(true)
    const nonlinear = result.nonlinear
    if (nonlinear === null) throw new Error("expected nonlinear output")
    expect(meanX(result.displacement)).toBeCloseTo(L * (sigma / E + strain), 3)
    const set = nonlinear.unloaded
    if (set === null) throw new Error("expected the unloaded state")
    expect(meanX(set.displacement)).toBeCloseTo(L * strain, 3)
    const peeq = nonlinear.plasticStrain
    if (peeq === null) throw new Error("expected the plastic strain")
    for (let n = 0; n < peeq.length; n++) expect(peeq[n]).toBeCloseTo(strain, 5)
    // A uniform bar unloads to no stress at all.
    expect(Math.max(...set.vonMises)).toBeLessThan(1e-3 * sigma)
    // Two steps, each reached in full, the first in at least ten increments.
    expect(nonlinear.steps.map((s) => s.reached)).toEqual([1, 1])
    expect(nonlinear.steps[0]?.increments).toBeGreaterThanOrEqual(10)
    expect(coord(part.mesh, 0)).toHaveLength(3)
  }, 120_000)

  it("stops short of a load the bar cannot carry, saying how far it got", async () => {
    const part = await meshPart("cantilever", 5)
    const perfectlyPlastic = { E, nu: 0.3, density: 7.85e-9, plastic: [curve[0]] as const }
    const error = await failureOf(
      solveLinearStatic({
        mesh: part.mesh,
        materials: { all: perfectlyPlastic },
        supports: [
          {
            kind: "sliding",
            nodes: nodesOf(part, part.face(planeWithNormal([-1, 0, 0]))),
            normal: [-1, 0, 0],
          },
          {
            kind: "sliding",
            nodes: nodesOf(part, part.face(planeWithNormal([0, -1, 0]))),
            normal: [0, -1, 0],
          },
          {
            kind: "sliding",
            nodes: nodesOf(part, part.face(planeWithNormal([0, 0, -1]))),
            normal: [0, 0, -1],
          },
        ],
        loads: [
          {
            kind: "faceForce",
            faces: elementFacesOf(part, part.face(planeWithNormal([1, 0, 0]))),
            total: [1.1 * yieldStress * A, 0, 0],
          },
        ],
        ties: [],
        contacts: [],
        connectors: [],
        workDir: part.workDir,
        nonlinear: { largeDeformation: false, maxIncrement: 0.1, unload: false },
      }),
    )
    expect(error.code).toBe("LoadNotReached")
    // The limit load σy A is 1/1.1 of what was asked: the solve stops just short of it.
    const reached = error.stopped?.stepTime ?? NaN
    expect(reached).toBeGreaterThan(0.85)
    expect(reached).toBeLessThanOrEqual(1 / 1.1 + 1e-6)
  }, 120_000)
})
