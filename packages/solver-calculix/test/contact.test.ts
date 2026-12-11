import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { allocator } from "../src/connectors/nodes.ts"
import {
  compileContact,
  contactOutput,
  penaltySlope,
  stabiliserPart,
  stabilisers,
} from "../src/contact.ts"
import type { CompiledLoads } from "../src/loads.ts"
import { diagnoseLog } from "../src/log.ts"
import {
  parseContactForces,
  parseContactFrd,
  parseCvgCounts,
  parseSta,
} from "../src/readers/contact.ts"
import { incrementWatcher } from "../src/solve.ts"
import { writeStaticBlock } from "../src/static-step.ts"
import type { ContactTouch, IncrementProgress, SolverMesh } from "../src/types.ts"
import { compiledConstraints } from "./compile.ts"

/*
 * Face-to-face penalty contact (assemblies spec 05): the deck cards, and the readers on output
 * recorded from the real ccx 2.24 (the s2s-c3d10 spike's press: two blocks, 10 MPa, frictionless;
 * the same blocks pulled apart; a two-step deck).
 */

const FIXTURES = join(import.meta.dirname, "fixtures")
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8")

/** A C3D10's ten node ids from its first corner; midsides at the corners (geometry is not read). */
const tet = (o: number) => [o, o + 1, o + 2, o + 3, o, o + 1, o + 2, o + 3, o, o + 1]

/** No loads, for writing a step block on its own. */
const NO_LOADS: CompiledLoads = {
  nodalForces: new Map(),
  gravity: undefined,
  equivalentNodalForces: new Map(),
  appliedTotal: [0, 0, 0],
}

/** Two C3D10 tets sharing nothing: one side each, faces F1. */
const TWO_TETS: SolverMesh = (() => {
  const corners = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]
  const nodes: number[] = []
  for (const dz of [0, -2]) for (const [x = 0, y = 0, z = 0] of corners) nodes.push(x, y, z + dz)
  return { nodes: Float64Array.from(nodes), elements: Uint32Array.from([...tet(0), ...tet(4)]) }
})()
const STEEL = { all: { E: 210_000, nu: 0.3, density: 7.85e-9 } }
const SIDES = [[[0, 1] as const], [[1, 1] as const]] as const

const cards = (friction: number | null, scale = 1) => {
  const c = compileContact(
    { sides: SIDES, friction, touch: "area" },
    0,
    TWO_TETS,
    STEEL,
    new Set(),
    scale,
  )
  const out: string[] = []
  c.part.model?.(out)
  return { c, out }
}

describe("the contact deck", () => {
  it("writes the derived slope, K = 10 E / h, as LINEAR, never HARD", () => {
    const { c, out } = cards(null)
    expect(c.slope).toBeCloseTo(penaltySlope(210_000, c.elementSize), 6)
    expect(out).toContain("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR")
    expect(out.join("\n")).not.toMatch(/HARD/)
    expect(out).toContain("*CONTACT PAIR, INTERACTION=SI1, TYPE=SURFACE TO SURFACE")
  })

  it("writes no *FRICTION for a frictionless pair, and μ with a stick slope K/100 otherwise", () => {
    expect(cards(null).out.join("\n")).not.toMatch(/\*FRICTION/)
    const { c, out } = cards(0.2)
    const at = out.indexOf("*FRICTION")
    expect(at).toBeGreaterThan(0)
    const [mu, lambda] = (out[at + 1] ?? "").split(",").map(Number)
    expect(mu).toBeCloseTo(0.2, 12)
    expect(lambda).toBeCloseTo(c.slope / 100, 3)
  })

  it("makes the contact ten times stiffer for the stiffened re-solve", () => {
    expect(cards(null, 10).c.slope).toBeCloseTo(10 * cards(null).c.slope, 3)
  })

  it("runs a contact step in increments, without random contact removal, writing its last increment only", () => {
    const out: string[] = []
    writeStaticBlock(out, {
      loads: NO_LOADS,
      reactionSets: [[0]],
      solver: "spooles",
      parts: [],
      stepping: { contact: true, nonlinear: null, plastic: false },
    })
    expect(out.slice(0, 5)).toEqual([
      "*STEP, INC=200",
      "*STATIC, SOLVER=SPOOLES",
      "0.1, 1., 1.e-5, 0.25",
      "*CONTROLS, PARAMETERS=CONTACT",
      ", 0.",
    ])
    expect(out).toContain("*CONTACT FILE, FREQUENCY=1000")
    expect(out.filter((l) => l.startsWith("*STEP"))).toHaveLength(1)
  })

  it("writes two steps when a part closes the pairs first, its loads and outputs in the second", () => {
    const out: string[] = []
    writeStaticBlock(out, {
      loads: NO_LOADS,
      reactionSets: [],
      solver: "spooles",
      parts: [
        {
          id: "preload",
          twoStep: { first: (o) => o.push("** close"), hold: (o) => o.push("** hold") },
          firstOutput: (o) => o.push("** read the close"),
        },
      ],
      stepping: { contact: true, nonlinear: null, plastic: false },
    })
    const steps = out.flatMap((l, i) => (l.startsWith("*STEP") ? [i] : []))
    expect(steps).toHaveLength(2)
    expect(out.indexOf("** close")).toBeLessThan(steps[1] ?? 0)
    expect(out.indexOf("** read the close")).toBeLessThan(steps[1] ?? 0)
    expect(out.indexOf("** hold")).toBeGreaterThan(steps[1] ?? 0)
    expect(out.indexOf("*NODE FILE, FREQUENCY=1000")).toBeGreaterThan(steps[1] ?? 0)
    // The first step's end is read too: the pairs' state when the bolts are tight.
    expect(out.indexOf("*CONTACT FILE, FREQUENCY=1000")).toBeLessThan(steps[1] ?? 0)
  })
})

describe("reading contact output of ccx 2.24", () => {
  const pair = [{ slave: "C1S", master: "C1M" }]

  it("reads CF: force on the slave, area, normal force negative in compression", () => {
    const forces = parseContactForces(fixture("contact-press.dat"), pair)
    if (typeof forces === "string") throw new Error(forces)
    const f = forces.get("C1S/C1M")
    expect(f?.force[2]).toBeCloseTo(1000, 3)
    expect(f?.area).toBeCloseTo(100.0024, 3)
    expect(f?.normal).toBeCloseTo(-1000, 3)
    expect(f?.at[0]).toBeCloseTo(5.000071, 5)
  })

  it("reads a pair open everywhere as open, not as NaN or a missing pair", () => {
    const forces = parseContactForces(fixture("contact-open.dat"), pair)
    if (typeof forces === "string") throw new Error(forces)
    expect(forces.get("C1S/C1M")).toMatchObject({ area: 0, normal: 0, shear: 0 })
  })

  it("fails closed when a pair asked for is not printed, or a number is not a number", () => {
    expect(
      parseContactForces(fixture("contact-press.dat"), [{ slave: "C2S", master: "C2M" }]),
    ).toMatch(/no contact force for pair C2S\/C2M/)
    const broken = fixture("contact-press.dat").replace("1.000024E+02", "NaN")
    expect(parseContactForces(broken, pair)).toMatch(/not a number/)
  })

  it("reads COPEN and CPRESS per slave node from the .frd's CONTACT block", () => {
    const frd = parseContactFrd(fixture("contact-press.frd"), 10_400)
    if (typeof frd === "string") throw new Error(frd)
    const n = 10_001 - 1
    expect(frd.values[6 * n]).toBeCloseTo(-1.58726e-5, 10)
    expect(frd.values[6 * n + 3]).toBeCloseTo(9.99976, 5)
    expect(parseContactFrd(fixture("contact-press.dat"), 10_400)).toMatch(/no CONTACT block/)
  })

  it("counts increments and cut-backs per step from the .sta, and says when a step fell short", () => {
    expect(parseSta(fixture("contact-press.sta"), 1)).toEqual([
      { increments: 6, cutbacks: 0, reached: 1 },
    ])
    const two = parseSta(fixture("contact-two-steps.sta"), 2)
    if (typeof two === "string") throw new Error(two)
    expect(two.map((s) => s.increments)).toEqual([7, 6])
    expect(two.every((s) => s.reached === 1)).toBe(true)
    // A frictional block's run: three attempts of increment 2 did not converge ("1U" to "3U").
    expect(parseSta(fixture("contact-cutbacks.sta"), 1)).toEqual([
      { increments: 11, cutbacks: 3, reached: 1 },
    ])
    const short = fixture("contact-press.sta").split("\n").slice(0, -2).join("\n")
    expect(parseSta(short, 1)).toEqual([{ increments: 5, cutbacks: 0, reached: 0.825 }])
  })

  it("reads the last increment's contact element counts from the .cvg", () => {
    expect(parseCvgCounts(fixture("contact-press.cvg"))).toEqual([1596, 1596])
  })

  it("follows the steps and increments in the log as ccx prints it", () => {
    const seen: IncrementProgress[] = []
    const watch = incrementWatcher(2, (p) => seen.push(p))
    const log = fixture("contact-two-steps.log")
    // In pieces that split lines, as the process streams them.
    for (let i = 0; i < log.length; i += 37) watch(log.slice(i, i + 37))
    expect(seen[0]).toEqual({ step: 1, steps: 2, increment: 1, stepTime: 0.1 })
    expect(seen.at(-1)).toMatchObject({ step: 2, steps: 2, stepTime: 1 })
  })

  it("tells a contact step that gave up from a linear solver fault", () => {
    const log =
      "\n *ERROR: increment size smaller than minimum\n best solution and residuals are in the frd file\n"
    expect(diagnoseLog(log)).toEqual({
      kind: "incrementsStopped",
      line: "*ERROR: increment size smaller than minimum best solution and residuals are in the frd file",
    })
  })
})

/**
 * A cone resting its tip on a slab: the slab's tet is fixed, the cone's (its tip at the origin, its
 * base at z = 3) is held by nothing but the contact with the slab's top face.
 */
const TIP_ON_SLAB: SolverMesh = {
  nodes: Float64Array.from([
    // The cone: its tip, then its base.
    0,
    0,
    0,
    1,
    0,
    3,
    -0.5,
    Math.sqrt(3) / 2,
    3,
    -0.5,
    -Math.sqrt(3) / 2,
    3,
    // The slab: its top face, then its bottom corner.
    -1,
    -1,
    0,
    2,
    -1,
    0,
    -1,
    2,
    0,
    0,
    0,
    -1,
  ]),
  elements: Uint32Array.from([...tet(0), ...tet(4)]),
}
/** The cone's three faces round its tip (each holds corner 0), and the slab's top face. */
const TIP_SIDES = [[[0, 1] as const, [0, 2] as const, [0, 4] as const], [[1, 1] as const]] as const

const pressedDeck = (touch: ContactTouch) => {
  const mesh = TIP_ON_SLAB
  const constraints = compiledConstraints(mesh, [{ kind: "fixed", nodes: [4, 5, 6, 7] }])
  const contact = compileContact(
    { sides: TIP_SIDES, friction: null, touch },
    0,
    mesh,
    STEEL,
    new Set([4, 5, 6, 7]),
    1,
  )
  const held = stabilisers(mesh, STEEL, constraints, [], [], [contact])
  const part = stabiliserPart(held, mesh, allocator(mesh))
  const model: string[] = []
  part.model?.(model)
  const block: string[] = []
  writeStaticBlock(block, {
    loads: NO_LOADS,
    reactionSets: [],
    solver: "spooles",
    parts: [part],
    stepping: { contact: true, nonlinear: null, plastic: false },
  })
  return { held, part, model, block }
}

describe("pressing a point or line contact shut (spike press-point-contact)", () => {
  it("holds a body that touches at a point on springs to grounds, pressed along the contact normal in a first step", () => {
    const { held, model, block } = pressedDeck("pointOrLine")
    expect(held).toHaveLength(1)
    const press = held[0]?.press
    if (press === null || press === undefined) throw new Error("the tip should be pressed")
    // Straight down onto the slab.
    expect(press[0]).toBeCloseTo(0, 9)
    expect(press[1]).toBeCloseTo(0, 9)
    expect(press[2]).toBeLessThan(0)
    expect(model.some((l) => l.startsWith("*ELEMENT, TYPE=SPRING2"))).toBe(true)
    expect(model.some((l) => l.startsWith("*ELEMENT, TYPE=SPRING1"))).toBe(false)
    expect(model).toContain("STAB1G, 1, 3, 0.")
    const steps = block.flatMap((l, i) => (l.startsWith("*STEP") ? [i] : []))
    expect(steps).toHaveLength(2)
    const moved = block.findIndex((l) => l.startsWith("STAB1G, 3, 3, -"))
    expect(moved).toBeGreaterThan(steps[0] ?? 0)
    expect(moved).toBeLessThan(steps[1] ?? 0)
    // The grounds stay where the press left them while the loads go on.
    expect(block.slice(steps[1]).some((l) => l === block[moved])).toBe(true)
  })

  it("measures the springs' force from their grounds, so a body that followed the press carries nothing", () => {
    const { held } = pressedDeck("pointOrLine")
    const press = held[0]?.press ?? [0, 0, 0]
    const u = new Float64Array(3 * 8)
    for (let n = 0; n < 4; n++) u.set(press, 3 * n)
    const files = {
      forces: new Map(),
      frd: { values: new Float64Array(), written: new Uint8Array() },
      steps: [],
      lastCounts: [],
    }
    expect(contactOutput([], held, files, u).stabilised[0]?.springForce).toBeCloseTo(0, 12)
    expect(
      contactOutput([], held, files, new Float64Array(3 * 8)).stabilised[0]?.springForce,
    ).toBeGreaterThan(0)
  })

  it("leaves a body that touches over an area on grounded springs, in one step", () => {
    const { held, model, block } = pressedDeck("area")
    expect(held[0]?.press).toBeNull()
    expect(model.some((l) => l.startsWith("*ELEMENT, TYPE=SPRING1"))).toBe(true)
    expect(block.filter((l) => l.startsWith("*STEP"))).toHaveLength(1)
  })
})
