import {
  type DeckRun,
  byNode,
  datBlocks,
  deckCoords,
  deckNodeSet,
  finished,
  frdWithoutStamp,
  lastBlock,
  mean,
  namNodes,
  readFrd,
  staTotals,
  tieMissesInLog,
} from "./outputs.ts"

/*
 * The nine spikes of docs/specs/assemblies/00-foundation.md section 6: which decks each runs and
 * how it reads a number from them. The expected values, tolerances and sources are data, in each
 * spike's expected.json; run.ts pairs the two by check id and refuses a check missing on either side.
 */

export const SPIKE_NAMES = [
  "tie-c3d10-gap",
  "s2s-c3d10",
  "mortar-c3d10",
  "contact-determinism",
  "hard-is-linear",
  "clearance-negative",
  "spring-plain-nodes",
  "beam-rotation-equation",
  "pretension-beam",
] as const
export type SpikeName = (typeof SPIKE_NAMES)[number]

export type Measured = number | boolean

export interface DeckSpec {
  readonly job: string
  /** How many times to run it (determinism); default 1. */
  readonly repeat?: number
  /** OMP and solver threads; default 1. */
  readonly threads?: number
}

export interface Runs {
  /** A finished or failed run of a deck this spike lists. */
  readonly run: (
    job: string,
    options?: { readonly index?: number; readonly threads?: number },
  ) => DeckRun
  /** The deck text. */
  readonly deck: (job: string) => string
}

export interface Spike {
  readonly decks: readonly DeckSpec[]
  /** Every check id of expected.json → its measured value; notes are printed, never judged. */
  readonly measure: (runs: Runs) => { values: Record<string, Measured>; notes: string[] }
}

/** A number read from a run, or NaN when the run left nothing to read (it then fails its check). */
const num = (read: () => number): number => {
  try {
    return read()
  } catch {
    return Number.NaN
  }
}

const text = (value: string | null, what: string): string => {
  if (value === null) throw new Error(`no ${what}`)
  return value
}
const dat = (run: DeckRun) => text(run.dat, `${run.job}.dat`)
const frd = (run: DeckRun) => text(run.frd, `${run.job}.frd`)

const row = (rows: readonly (readonly number[])[], i: number): readonly number[] => {
  const r = rows.at(i)
  if (r === undefined) throw new Error(`no row ${i}`)
  return r
}
const at = (values: readonly number[], i: number): number => {
  const v = values.at(i)
  if (v === undefined) throw new Error(`no value ${i}`)
  return v
}

/** Mean of one displacement component over a printed node set (last increment). */
const meanU = (run: DeckRun, set: string, dof: 0 | 1 | 2) =>
  mean(
    [...byNode(lastBlock(dat(run), `displacements (vx,vy,vz) for set ${set}`)).values()].map((v) =>
      at(v, dof),
    ),
  )

/** One node's printed displacement (last increment). */
const nodeU = (run: DeckRun, set: string, node: number, dof: 0 | 1 | 2) => {
  const values = byNode(lastBlock(dat(run), `displacements (vx,vy,vz) for set ${set}`)).get(node)
  if (values === undefined) throw new Error(`node ${node} not printed`)
  return at(values, dof)
}

/** Area, normal force and shear force of a face-to-face pair (`*CONTACT PRINT` CF, last increment). */
const contactForce = (run: DeckRun, slave: string, master: string) => {
  const last = row(
    lastBlock(dat(run), `statistics for slave set ${slave}, master set ${master}`).rows,
    -1,
  )
  return { area: at(last, 0), normal: at(last, 1), shear: at(last, 2) }
}

/** Contact pressures at the slave integration points (`*CONTACT PRINT` CSTR, last increment). */
const pressures = (run: DeckRun) => lastBlock(dat(run), "contact stress").rows.map((r) => at(r, -3))

/**
 * Nodal contact pressures CPRESS from the .frd CONTACT block (mortar prints no CSTR in the .dat),
 * at the nodes `keep` accepts.
 */
const frdPressures = (run: DeckRun, keep: (node: number) => boolean) => {
  const contact = readFrd(frd(run)).results.get("CONTACT")
  if (contact === undefined) throw new Error("no CONTACT block")
  return [...contact.values].filter(([node]) => keep(node)).map(([, v]) => at(v, 3))
}

const increments = (run: DeckRun): string => {
  if (run.sta === null) return `${run.job}: no .sta`
  const { increments: n, iterations } = staTotals(run.sta)
  return `${run.job}: ${n} increments, ${iterations} iterations, ${run.seconds.toFixed(2)} s`
}

const sameSet = (a: readonly number[], b: readonly number[]) => {
  const sortedB = b.toSorted((x, y) => x - y)
  return a.length === b.length && a.toSorted((x, y) => x - y).every((v, i) => v === sortedB[i])
}

/** The two runs wrote the same .frd, apart from ccx's date and time stamp. */
const sameFrd = (a: DeckRun, b: DeckRun) =>
  a.frd !== null && b.frd !== null && frdWithoutStamp(a.frd) === frdWithoutStamp(b.frd)

/** Mean radial displacement of the hub bore (nodes HUBIN), from the printed displacements. */
const boreRadial = (run: DeckRun, deck: string) => {
  const coords = deckCoords(deck)
  const u = byNode(lastBlock(dat(run), "displacements (vx,vy,vz) for set HUBIN"))
  return mean(
    [...u].map(([node, v]) => {
      const c = coords.get(node)
      if (c === undefined) throw new Error(`node ${node} not in the deck`)
      const [x = 0, y = 0] = c
      return (at(v, 0) * x + at(v, 1) * y) / Math.hypot(x, y)
    }),
  )
}

/** The spider's rotation node 50002 (its translations are the rotations), from NCONN. */
const SPIDER_REF = 50001
const SPIDER_ROT = 50002

const beamTip = (run: DeckRun) => ({
  ux: num(() => nodeU(run, "NCONN", SPIDER_REF, 0)),
  rotY: num(() => nodeU(run, "NCONN", SPIDER_ROT, 1)),
  rotZ: num(() => nodeU(run, "NCONN", SPIDER_ROT, 2)),
})

/** Step-end reactions of the joint deck: the base's total z force and the bolt anchor's force. */
const jointForces = (run: DeckRun, time: number) => ({
  base: num(() =>
    at(row(lastBlock(dat(run), "total force (fx,fy,fz) for set BASE", time).rows, 0), 2),
  ),
  bolt: num(
    () => -at(row(lastBlock(dat(run), "forces (fx,fy,fz) for set ANCHOR", time).rows, 0), 3),
  ),
})

export const SPIKES: { readonly [K in SpikeName]: Spike } = {
  "tie-c3d10-gap": {
    decks: [{ job: "tie_gap" }, { job: "tie_gap_adjust" }, { job: "tie_gap_miss" }],
    measure: ({ run, deck }) => {
      const gap = run("tie_gap")
      const adjust = run("tie_gap_adjust")
      const miss = run("tie_gap_miss")
      const slaveX = (r: DeckRun) =>
        num(() => {
          const coords = readFrd(frd(r)).coords
          return Math.min(
            ...deckNodeSet(deck(r.job), "SLAVE").map((n) => at(coords.get(n) ?? [], 0)),
          )
        })
      const missDeck = deck("tie_gap_miss")
      const coords = deckCoords(missDeck)
      const beyond = deckNodeSet(missDeck, "SLAVE").filter((n) => at(coords.get(n) ?? [], 1) > 10.5)
      const misses = tieMissesInLog(miss.log)
      const missNam = miss.tieMissNam === null ? [] : namNodes(miss.tieMissNam)
      return {
        values: {
          finished: finished(gap),
          tipDisplacement: num(() => meanU(gap, "TIP", 0)),
          reaction: num(() =>
            at(row(lastBlock(dat(gap), "total force (fx,fy,fz) for set FIXX").rows, 0), 0),
          ),
          gapKept: slaveX(gap),
          adjustCloses: slaveX(adjust),
          missedNodes: misses.length,
          missesAreBeyondMaster: sameSet(misses, beyond),
          missesInNam: misses.every((n) => missNam.includes(n)),
          namWithoutMisses: gap.tieMissNam === null ? 0 : namNodes(gap.tieMissNam).length,
        },
        notes: [
          `tie_gap: ${(gap.log.match(/\*WARNING/g) ?? []).length} warnings ("DOF … is not active": slave nodes on the symmetry planes)`,
        ],
      }
    },
  },

  "s2s-c3d10": {
    decks: [{ job: "s2s" }],
    measure: ({ run }) => {
      const s2s = run("s2s")
      return {
        values: {
          finished: finished(s2s),
          cfPrinted: (s2s.dat ?? "").includes("statistics for slave set C1S, master set C1M"),
          normalForce: num(() => -contactForce(s2s, "C1S", "C1M").normal),
          contactArea: num(() => contactForce(s2s, "C1S", "C1M").area),
          meanPressure: num(() => mean(pressures(s2s))),
          topDisplacement: num(() => meanU(s2s, "TOP", 2)),
        },
        notes: [increments(s2s)],
      }
    },
  },

  "mortar-c3d10": {
    decks: [{ job: "mortar" }],
    measure: ({ run, deck }) => {
      const mortar = run("mortar")
      // slave nodes on the face's edges lie on the symmetry planes or the free sides; ccx gives
      // the edge nodes no multiplier (CPRESS 0), so the pressure is read off the edges
      const coords = deckCoords(deck("mortar"))
      const inside = (node: number) => {
        const [x = 0, y = 0] = coords.get(node) ?? []
        return x > 1e-6 && x < 10 - 1e-6 && y > 1e-6 && y < 10 - 1e-6
      }
      const base = () => row(lastBlock(dat(mortar), "total force (fx,fy,fz) for set BASE").rows, 0)
      return {
        values: {
          finished: finished(mortar),
          baseReaction: num(() => at(base(), 2)),
          meanPressure: num(() => mean(frdPressures(mortar, inside))),
          edgeNodesWithoutPressure: num(
            () => frdPressures(mortar, (n) => !inside(n)).filter((p) => Math.abs(p) < 1e-6).length,
          ),
          topDisplacement: num(() => meanU(mortar, "TOP", 2)),
          lateralReaction: num(() => Math.hypot(at(base(), 0), at(base(), 1))),
          cstrPrinted: datBlocks(mortar.dat ?? "").some((b) =>
            b.title.startsWith("contact stress"),
          ),
          cfPrinted: (mortar.dat ?? "").includes("statistics for slave set C1S, master set C1M"),
        },
        notes: [
          increments(mortar),
          `interior nodal pressures ${num(() => Math.min(...frdPressures(mortar, inside))).toFixed(2)} to ${num(() => Math.max(...frdPressures(mortar, inside))).toFixed(2)} MPa`,
        ],
      }
    },
  },

  "contact-determinism": {
    decks: [
      { job: "press", repeat: 2 },
      { job: "press", threads: 4 },
      { job: "press_friction", repeat: 2 },
      { job: "press_friction_alea0", repeat: 2 },
    ],
    measure: ({ run }) => {
      const all = [
        run("press"),
        run("press", { index: 1 }),
        run("press", { threads: 4 }),
        run("press_friction"),
        run("press_friction", { index: 1 }),
        run("press_friction_alea0"),
        run("press_friction_alea0", { index: 1 }),
      ]
      return {
        values: {
          pressRepeats: sameFrd(run("press"), run("press", { index: 1 })),
          frictionRepeats: sameFrd(run("press_friction"), run("press_friction", { index: 1 })),
          alea0Accepted:
            finished(run("press_friction_alea0")) &&
            /alea =\s+0\.0/.test(run("press_friction_alea0").log),
          alea0Repeats: sameFrd(
            run("press_friction_alea0"),
            run("press_friction_alea0", { index: 1 }),
          ),
          threadsRepeat: sameFrd(run("press"), run("press", { threads: 4 })),
          randomRemovalReached: all.some((r) =>
            r.log.includes("number of contact elements stabilized"),
          ),
        },
        notes: [increments(run("press")), increments(run("press_friction"))],
      }
    },
  },

  "hard-is-linear": {
    decks: [{ job: "hard" }],
    measure: ({ run }) => {
      const hard = run("hard")
      return {
        values: {
          finished: finished(hard),
          hardWarning: hard.log.includes("*WARNING reading *SURFACE BEHAVIOR: hard"),
          slopeWarning: hard.log.includes("K must"),
        },
        notes: [],
      }
    },
  },

  "clearance-negative": {
    decks: [
      { job: "fit" },
      { job: "fit_fine" },
      { job: "fit_shifted" },
      { job: "fit_shifted_fine" },
      { job: "flat_clearance" },
    ],
    measure: ({ run, deck }) => {
      const bore = (job: string) => num(() => boreRadial(run(job), deck(job)))
      return {
        values: {
          clearanceBore: bore("fit"),
          clearanceFineBore: bore("fit_fine"),
          clearanceFinePressure: num(() => mean(pressures(run("fit_fine")))),
          clearanceFineArea: num(() => contactForce(run("fit_fine"), "C2S", "C2M").area),
          shiftedBore: bore("fit_shifted"),
          shiftedFineBore: bore("fit_shifted_fine"),
          shiftedFinePressure: num(() => mean(pressures(run("fit_shifted_fine")))),
          shiftedFineArea: num(() => contactForce(run("fit_shifted_fine"), "C2S", "C2M").area),
          flatClearancePressure: num(() => mean(pressures(run("flat_clearance")))),
        },
        notes: [
          `fit_fine *CLEARANCE pressures: ${num(() => Math.min(...pressures(run("fit_fine")))).toFixed(1)} to ${num(() => Math.max(...pressures(run("fit_fine")))).toFixed(1)} MPa`,
          `fit_shifted_fine pressures: ${num(() => Math.min(...pressures(run("fit_shifted_fine")))).toFixed(1)} to ${num(() => Math.max(...pressures(run("fit_shifted_fine")))).toFixed(1)} MPa`,
          increments(run("fit_fine")),
          increments(run("fit_shifted_fine")),
        ],
      }
    },
  },

  "spring-plain-nodes": {
    decks: [{ job: "spring" }],
    measure: ({ run }) => {
      const spring = run("spring")
      const rf = (node: number, dof: 0 | 1 | 2) =>
        num(() =>
          at(
            byNode(lastBlock(dat(spring), "forces (fx,fy,fz) for set NCONN")).get(node) ?? [],
            dof,
          ),
        )
      return {
        values: {
          finished: finished(spring),
          refX: num(() => nodeU(spring, "NCONN", SPIDER_REF, 0)),
          refY: num(() => nodeU(spring, "NCONN", SPIDER_REF, 1)),
          rotX: num(() => nodeU(spring, "NCONN", SPIDER_ROT, 0)),
          rotY: num(() => nodeU(spring, "NCONN", SPIDER_ROT, 1)),
          groundForce: rf(50003, 0),
          groundMoment: rf(50004, 0),
        },
        notes: [],
      }
    },
  },

  "beam-rotation-equation": {
    decks: [
      { job: "beam_b31_circ" },
      { job: "beam_b31_pipe" },
      { job: "beam_b32_circ" },
      { job: "beam_b32_circ_knot" },
    ],
    measure: ({ run }) => {
      const plain = beamTip(run("beam_b32_circ"))
      const knot = beamTip(run("beam_b32_circ_knot"))
      return {
        values: {
          b31CircAccepted: finished(run("beam_b31_circ")),
          b31PipeAccepted: finished(run("beam_b31_pipe")),
          b32TipDisplacement: plain.ux,
          b32Twist: plain.rotZ,
          knotTipDisplacement: knot.ux,
          knotTipRotation: knot.rotY,
          knotTwist: knot.rotZ,
        },
        notes: [
          `beam_b31_circ: ${
            run("beam_b31_circ")
              .log.match(/\*ERROR[^\n]*\n[^\n]*/)?.[0]
              .replace(/\s+/g, " ") ?? "no error"
          }`,
          `beam_b31_pipe: ${
            run("beam_b31_pipe")
              .log.match(/\*ERROR[^\n]*\n[^\n]*\n[^\n]*/)?.[0]
              .replace(/\s+/g, " ") ?? "no error"
          }`,
        ],
      }
    },
  },

  "pretension-beam": {
    decks: [
      { job: "pretension_joint_noknots" },
      { job: "pretension_shear" },
      { job: "pretension_joint" },
      { job: "pretension_shear_knots" },
      { job: "pretension_shear_knots_eq" },
    ],
    measure: ({ run }) => {
      const spec1 = jointForces(run("pretension_joint_noknots"), 1)
      const spec2 = jointForces(run("pretension_joint_noknots"), 2)
      const knots1 = jointForces(run("pretension_joint"), 1)
      const knots2 = jointForces(run("pretension_joint"), 2)
      const shear = beamTip(run("pretension_shear"))
      const knotsOnly = beamTip(run("pretension_shear_knots"))
      const withEquations = beamTip(run("pretension_shear_knots_eq"))
      return {
        values: {
          specPreload: spec1.base,
          specBoltAfterLoad: spec2.bolt,
          specShearThroughCut: shear.ux,
          knotsPreload: knots1.base,
          knotsBoltAfterLoad: knots2.bolt,
          knotsJointAfterLoad: knots2.base,
          knotsOnlyShearThroughCut: knotsOnly.ux,
          equationsShearThroughCut: withEquations.ux,
          equationsRotationThroughCut: withEquations.rotY,
          equationsTwistThroughCut: withEquations.rotZ,
        },
        notes: [],
      }
    },
  },
}
