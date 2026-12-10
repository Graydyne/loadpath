import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { diagnoseLog } from "../src/log.ts"
import { type NodeUse, compileTie } from "../src/ties.ts"
import type { FaceInfo } from "@loadpath/mesher-gmsh"
import { solveLinearStatic, type Tie } from "../src/index.ts"
import {
  type Part,
  coord,
  elementFacesOf,
  meshPart,
  near,
  nodesOf,
  planeWithNormal,
  relativeError,
  runLive,
  workDir,
} from "./fixtures.ts"

/*
 * Bonded across a gap (assemblies spec 03): the deck's *TIE, the rules that choose its slave side
 * and tolerance, the nodes it leaves unconnected, and a split bar in tension tied across 0.1 mm.
 */

const STEEL = { E: 210_000, nu: 0.3, density: 7.85e-9 }
const FIXTURES = join(import.meta.dirname, "fixtures")

/** The plane face with outward normal `n` whose centroid has `at` on the normal's axis. */
const planeAt =
  (n: readonly [number, number, number], axis: 0 | 1 | 2, at: number) => (f: FaceInfo) =>
    planeWithNormal(n)(f) && near(f.centroid[axis], at, 1e-6)

const NONE: ReadonlySet<number> = new Set()

const deckOf = (part: Part, tie: Tie, use: Partial<NodeUse> = {}) => {
  const compiled = compileTie(tie, 0, part.mesh, {
    held: NONE,
    loaded: NONE,
    dependent: NONE,
    ...use,
  })
  const out: string[] = []
  compiled.part.model?.(out)
  return { compiled, out }
}

describe("a tie's deck cards", async () => {
  const bar = await meshPart("split-bar-gap", 5)
  const rootEnd = bar.face(planeAt([1, 0, 0], 0, 50))
  const tipEnd = bar.face(planeAt([-1, 0, 0], 0, 50.1))
  const sides = [elementFacesOf(bar, rootEnd), elementFacesOf(bar, tipEnd)] as const

  it("ties two element surfaces with a position tolerance of the gap plus a quarter element", () => {
    const { out } = deckOf(bar, { sides, gap: 0.1 })
    const tie = out.find((l) => l.startsWith("*TIE"))
    expect(out.filter((l) => l.startsWith("*SURFACE"))).toEqual([
      "*SURFACE, NAME=T1S, TYPE=ELEMENT",
      "*SURFACE, NAME=T1M, TYPE=ELEMENT",
    ])
    expect(out.at(-1)).toBe("T1S, T1M")
    const tolerance = Number(/POSITION TOLERANCE=([^,]+)/.exec(tie ?? "")?.[1])
    // 5 mm elements: 0.1 + 0.25 × about 5.
    expect(tolerance).toBeGreaterThan(0.1 + 0.25 * 3)
    expect(tolerance).toBeLessThan(0.1 + 0.25 * 7)
  })

  it("keeps ccx from moving nodes across a real gap, and lets it close round-off", () => {
    expect(deckOf(bar, { sides, gap: 0.1 }).out.at(-2)).toMatch(/, ADJUST=NO$/)
    expect(deckOf(bar, { sides, gap: 0.001 }).out.at(-2)).not.toMatch(/ADJUST/)
  })

  it("keeps loads and equations off the slave side, and puts held nodes on it", () => {
    const root = new Set(nodesOf(bar, rootEnd))
    const tie = { sides, gap: 0.1 }
    expect(deckOf(bar, tie, { loaded: root }).compiled.slave).toBe(1)
    expect(deckOf(bar, tie, { dependent: root }).compiled.slave).toBe(1)
    // A held slave node is left out of the tie by ccx, so its reaction carries no tie force.
    expect(deckOf(bar, tie, { held: root }).compiled.slave).toBe(0)
    // Both sides busy: whichever is the slave, its faces with a dependent node are left out.
    const both = [nodesOf(bar, rootEnd)[0] ?? -1, nodesOf(bar, tipEnd)[0] ?? -1]
    const { compiled } = deckOf(bar, tie, { dependent: new Set(both) })
    expect(both.some((n) => compiled.slaveArea.has(n))).toBe(false)
  })
})

describe("a strap tied onto a larger plate", () => {
  it("makes the smaller face the slave, even when the larger one is held or loaded", async () => {
    const lap = await meshPart("lap-strap", 5)
    const plate = lap.face(planeAt([0, 0, 1], 2, 5))
    const strap = lap.face(planeAt([0, 0, -1], 2, 5.1))
    const tie = {
      sides: [elementFacesOf(lap, plate), elementFacesOf(lap, strap)] as const,
      gap: 0.1,
    }
    const strapNodes = new Set(nodesOf(lap, strap))
    // The plate as slave would leave the four fifths of it outside the strap unconnected.
    expect(deckOf(lap, tie, { held: new Set(nodesOf(lap, plate)) }).compiled.slave).toBe(1)
    expect(deckOf(lap, tie, { loaded: strapNodes }).compiled.slave).toBe(1)
  })
})

describe("the nodes a tie leaves unconnected", () => {
  const log = readFileSync(join(FIXTURES, "tie-miss.log"), "utf8")
  const nam = readFileSync(join(FIXTURES, "tie-miss.nam"), "utf8")

  it("come from the log's 'no tied MPC' warnings, not the .nam file", () => {
    const diagnosis = diagnoseLog(log)
    if (diagnosis.kind !== "ok") throw new Error(diagnosis.kind)
    expect(diagnosis.untied).toEqual([10113, 10117, 10118, 10129, 10130, 10141, 10142])
    // The file also lists slave nodes a support holds: reading it would report false misses.
    expect(nam.trim().split("\n").length - 1).toBe(20)
  })

  it("are not passed on as solver warnings", () => {
    const diagnosis = diagnoseLog(log)
    expect(diagnosis.kind === "ok" && diagnosis.warnings).toEqual([])
  })
})

describe("a split bar tied across a 0.1 mm gap", () => {
  it("stretches as one bar, PL/AE, with every slave node connected", async () => {
    const bar = await meshPart("split-bar-gap", 2.5)
    const sides = [
      elementFacesOf(bar, bar.face(planeAt([1, 0, 0], 0, 50))),
      elementFacesOf(bar, bar.face(planeAt([-1, 0, 0], 0, 50.1))),
    ] as const
    const free = bar.face(planeAt([1, 0, 0], 0, 100.1))
    const result = await runLive(
      solveLinearStatic({
        mesh: bar.mesh,
        materials: { all: STEEL },
        supports: [
          {
            kind: "sliding",
            nodes: nodesOf(bar, bar.face(planeAt([-1, 0, 0], 0, 0))),
            normal: [1, 0, 0],
          },
          {
            kind: "sliding",
            nodes: nodesOf(
              bar,
              bar.face((f) => planeAt([0, -1, 0], 1, -5)(f) && f.centroid[0] < 50),
            ),
            normal: [0, 1, 0],
          },
          {
            kind: "sliding",
            nodes: nodesOf(
              bar,
              bar.face((f) => planeAt([0, 0, -1], 2, -5)(f) && f.centroid[0] < 50),
            ),
            normal: [0, 0, 1],
          },
        ],
        loads: [{ kind: "faceForce", faces: elementFacesOf(bar, free), total: [1000, 0, 0] }],
        ties: [{ sides, gap: 0.1 }],
        contacts: [],
        connectors: [],
        workDir: workDir(),
      }),
    )
    const tip = nodesOf(bar, free)
    const ux = tip.reduce((s, n) => s + (result.displacement[3 * n] ?? 0), 0) / tip.length
    // PL/AE over the 100 mm of steel; the gap is bridged rigidly.
    expect(relativeError(ux, (1000 * 100) / (100 * STEEL.E))).toBeLessThan(0.02)
    expect(result.tieMisses).toEqual([{ slave: expect.any(Number), nodes: [], share: 0 }])
    expect(coord(bar.mesh, tip[0] ?? 0)[0]).toBeCloseTo(100.1)
  })

  it("is refused as free when nothing ties the halves", async () => {
    const bar = await meshPart("split-bar-gap", 5)
    const exit = runLive(
      solveLinearStatic({
        mesh: bar.mesh,
        materials: { all: STEEL },
        supports: [{ kind: "fixed", nodes: nodesOf(bar, bar.face(planeAt([-1, 0, 0], 0, 0))) }],
        loads: [],
        ties: [],
        contacts: [],
        connectors: [],
        workDir: workDir(),
      }),
    )
    await expect(exit).rejects.toThrow(/do not hold the part/)
  })
})

describe("a tie between offset plates", () => {
  it("reports the slave nodes with no master opposite and their share of the slave face", async () => {
    const plates = await meshPart("tie-offset-plates", 4)
    const base = plates.face(planeAt([0, 0, 1], 2, 5))
    const top = plates.face(planeAt([0, 0, -1], 2, 5.1))
    const result = await runLive(
      solveLinearStatic({
        mesh: plates.mesh,
        materials: { all: STEEL },
        supports: [
          { kind: "fixed", nodes: nodesOf(plates, plates.face(planeAt([0, 0, -1], 2, 0))) },
        ],
        loads: [
          {
            kind: "faceForce",
            faces: elementFacesOf(plates, plates.face(planeAt([0, 0, 1], 2, 10.1))),
            total: [0, 0, 1000],
          },
        ],
        ties: [{ sides: [elementFacesOf(plates, base), elementFacesOf(plates, top)], gap: 0.1 }],
        contacts: [],
        connectors: [],
        workDir: workDir(),
      }),
    )
    const [miss] = result.tieMisses
    // Each plate overhangs the other by 8 mm: whichever is the slave, that strip finds no master.
    const ys = (miss?.nodes ?? []).map((n) => coord(plates.mesh, n)[1])
    expect(ys.length).toBeGreaterThan(0)
    expect(ys.every((y) => y < 8 || y > 40)).toBe(true)
    expect(miss?.share).toBeGreaterThan(0.1)
    expect(miss?.share).toBeLessThan(0.25)
    expect(result.warnings).toEqual([])
  })
})
