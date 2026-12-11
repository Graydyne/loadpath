import { describe, expect, it } from "vitest"
import { InterfaceIdSchema } from "@loadpath/contracts"
import type { ContactOutput } from "@loadpath/solver-calculix"
import { type ContactInput, judgeContact } from "../src/pipeline/contact-checks.ts"
import { FACE_ID, answer, example, newSession, ok, solve, textsOf } from "./helpers.ts"

/*
 * Contact (assemblies spec 05): the trust checks on plain solver output, then a real run of two
 * blocks pressed together, and the setup problems an agent sees before a run.
 */

const PLACES: ContactInput["places"] = {
  region: () => "the middle of the top",
  nameOf: (b) => ["the base", "the block"][b] ?? "a body",
  nodeAt: (n) => [n, 0, 0],
  bodyOfNode: (n) => (n < 100 ? 1 : 0),
  bodyOfElement: () => 0,
}

const pairOutput = (over: {
  opening?: number
  pressure?: number
  shear?: number
  area?: number
}): ContactOutput["pairs"][number] => ({
  slave: 0,
  force: [0, 0, 1000],
  at: [0, 0, 0],
  moment: [0, 0, 0],
  normalForce: 1000,
  shearForce: 0,
  area: over.area ?? 100,
  slope: 1e6,
  elementSize: 1,
  nodes: [1, 2, 3].map((node) => ({
    node,
    size: 1,
    opening: over.opening ?? -1e-6,
    pressure: over.pressure ?? 10,
    shear: over.shear ?? 0,
    slip: 0,
  })),
})

const input = (
  output: Partial<ContactOutput>,
  over: Partial<ContactInput> = {},
  friction: number | null = null,
): ContactInput => ({
  places: PLACES,
  contacts: [
    {
      between: ["the base", "the block"],
      interface: InterfaceIdSchema.make("i1"),
      item: null,
      pair: { sides: [[[0, 1]], [[1, 1]]], friction, touch: "area" },
    },
  ],
  output: {
    pairs: [pairOutput({})],
    steps: [{ increments: 6, cutbacks: 0, reached: 1 }],
    lastCounts: [12, 12],
    stabilised: [],
    ...output,
  },
  nodalLoads: new Map([[7, [0, 0, -1000]]]),
  preloads: 0,
  penaltyRaised: false,
  coarser: null,
  ...over,
})

describe("the contact checks", () => {
  it("pass a converged pair that sinks in by less than 0.1% of an element", () => {
    const outcome = judgeContact(input({}))
    expect(outcome.check.status).toBe("pass")
    expect(outcome.refusal).toBeNull()
    expect(outcome.interfaces[0]?.contact).toMatchObject({ state: "closed", normalForce: 1000 })
    expect(outcome.notes[0]).toMatch(/frictionless, because no friction coefficient was given/)
  })

  it("ask for one stiffer re-solve past 1% of an element, then refuse", () => {
    const deep = { pairs: [pairOutput({ opening: -0.02 })] }
    expect(judgeContact(input(deep)).stiffen).toBe(true)
    const after = judgeContact(input(deep, { penaltyRaised: true }))
    expect(after.stiffen).toBe(false)
    expect(after.refusal?.detail).toMatch(/ten times stiffer/)
    expect(after.check.status).toBe("fail")
  })

  it("warn between 0.1% and 1% of an element", () => {
    const outcome = judgeContact(input({ pairs: [pairOutput({ opening: -0.005 })] }))
    expect(outcome.check.status).toBe("warn")
    expect(outcome.stiffen).toBe(false)
  })

  it("refuse a body the stabilising springs hold, in words that say it slides when friction should hold it", () => {
    const leaning = { stabilised: [{ nodes: [1], springForce: 50 }] }
    const slides = judgeContact(input(leaning, {}, 0.2))
    expect(slides.refusal?.headline).toBe("No result: the block slides.")
    expect(slides.refusal?.detail).toMatch(/friction of 0\.2 cannot hold the load/)
    const unheld = judgeContact(input(leaning))
    expect(unheld.refusal?.headline).toBe("No result: nothing holds the block.")
    const neverClosed = judgeContact(
      input({ ...leaning, pairs: [pairOutput({ pressure: 0, area: 0 })] }),
    )
    expect(neverClosed.refusal?.headline).toBe(
      "No result: the contact with the block never closed.",
    )
    // At or below 0.1% of the load the springs are harmless.
    expect(
      judgeContact(input({ stabilised: [{ nodes: [1], springForce: 0.5 }] })).refusal,
    ).toBeNull()
  })

  it("warn when the contact was still switching in the last iterations", () => {
    expect(judgeContact(input({ lastCounts: [12, 14, 12] })).check.status).toBe("warn")
  })

  it("report an open pair as open: a valid physical outcome, not a failure", () => {
    const open = judgeContact(input({ pairs: [pairOutput({ pressure: 0, area: 0 })] }))
    expect(open.interfaces[0]?.contact?.state).toBe("open")
    expect(open.check.status).toBe("pass")
    expect(open.bodyForces).toEqual([])
  })

  it("says a pair at the friction limit everywhere is sliding", () => {
    const at = judgeContact(input({ pairs: [pairOutput({ shear: 2 })] }, {}, 0.2))
    expect(at.interfaces[0]?.contact).toMatchObject({ state: "sliding", slidingShare: 1 })
  })

  it("warn when a pair ends another way on the finer mesh", () => {
    const coarse = judgeContact(input({}))
    const fine = judgeContact(
      input({ pairs: [pairOutput({ pressure: 0, area: 0 })] }, { coarser: coarse }),
    )
    expect(fine.check.message).toMatch(/on the finer mesh the base and the block went from closed/)
  })
})

const STEEL = { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" }
const blocks = [
  { cmd: "geometry.import", path: example("stacked-blocks") },
  { cmd: "material.assign", custom: STEEL, target: "body1" },
  { cmd: "material.assign", custom: STEEL, target: "body2" },
  { cmd: "mesh.set", size: "5 mm" },
  {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "plane", normal: "-Z", near: [20, 10, 0], count: 1 } },
  },
  {
    cmd: "load.add",
    kind: "pressure",
    target: { query: { kind: "plane", normal: "+Z", near: [20, 10, 20], count: 1 } },
    value: "10 MPa",
  },
] as const

describe("two blocks pressed together through contact", () => {
  it("carries the whole press through the pair, each body balancing with it", async () => {
    const session = newSession()
    for (const c of blocks) await ok(session, c)
    await ok(session, { cmd: "contact.set", kind: "contact", between: ["body1", "body2"] })
    const summary = await solve(session)
    const pair = summary.interfaces?.[0]?.contact
    expect(pair?.normalForce).toBeGreaterThan(4000 * 0.999)
    expect(pair?.normalForce).toBeLessThan(4000 * 1.001)
    expect(pair?.state).toBe("closed")
    expect(summary.increments?.steps).toBe(1)
    for (const id of ["contact", "bodyBalance", "equilibrium"] as const)
      expect(summary.quality.checks.find((c) => c.id === id)?.status).not.toBe("fail")
    for (const text of textsOf(summary)) expect(text).not.toMatch(FACE_ID)
  }, 180_000)
})

describe("setting up contact", () => {
  it("flags a contact pair with no friction as frictionless, and never guesses one", async () => {
    const session = newSession()
    for (const c of blocks) await ok(session, c)
    await ok(session, { cmd: "contact.set", kind: "contact", between: ["body1", "body2"] })
    const checked = await answer(session, { cmd: "study.check" })
    const codes = checked.problems.map((p) => p.code)
    expect(codes).toContain("FrictionNotGiven")
    await ok(session, {
      cmd: "contact.set",
      kind: "contact",
      between: ["body1", "body2"],
      friction: 0.2,
    })
    const again = await answer(session, { cmd: "study.check" })
    expect(again.problems.map((p) => p.code)).not.toContain("FrictionNotGiven")
  })

  it("refuses contact in a frequency study and names the study type that can solve it", async () => {
    const session = newSession()
    for (const c of blocks) await ok(session, c)
    await ok(session, { cmd: "contact.set", kind: "contact", between: ["body1", "body2"] })
    await ok(session, { cmd: "study.set", analysis: { type: "modal" } })
    const checked = await answer(session, { cmd: "study.check" })
    const refusal = checked.problems.find((p) => p.code === "KindNotAvailable")
    expect(refusal?.message).toMatch(/A frequency study cannot model contact/)
    expect(refusal?.fix).toMatch(/Run a static study for contact/)
  })

  it("leaves touching bodies free by unzipping their shared face", async () => {
    const session = newSession()
    for (const c of blocks) await ok(session, c)
    await ok(session, { cmd: "contact.set", kind: "free", between: ["body1", "body2"] })
    await ok(session, {
      cmd: "support.add",
      kind: "fixed",
      target: { query: { kind: "plane", normal: "+Z", near: [20, 10, 20], count: 1 } },
    })
    const summary = await solve(session)
    expect(summary.status).not.toBe("refused")
    expect(summary.interfaces?.[0]).toMatchObject({ kind: "free" })
  }, 180_000)
})
