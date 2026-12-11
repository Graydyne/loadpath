import {
  STRESS_MEASURE_WORDS,
  convert,
  type StaticResults,
  type SummaryOf,
  type SummaryTable,
  cyclesText,
  lifeText,
  formatColumn,
  formatFactor,
  formatGrowth,
  formatRefinement,
  formatNumber,
  tidyNumbers,
} from "@loadpath/contracts"
import { ESTIMATE, NOT_MODELLED } from "@loadpath/study"
import { formatMeshStudy, meshStudyTable } from "@loadpath/text"
import type { ReportModelInput } from "./input"
import type { ForceCells, ReportKeyResult, ReportReactions, ReportResults } from "./model"

/*
 * What the report shows of each analysis type's numbers: one entry per type, so a new type does
 * not compile until it says what its report says. The verdict and the checks are common
 * (model.ts); this is the rest of the results section.
 */

type Vec3 = readonly [number, number, number]

export type AnalysisSections = Pick<
  ReportResults,
  | "keyResults"
  | "reactions"
  | "singularities"
  | "meshStudy"
  | "analysis"
  | "units"
  | "assumptions"
  | "numbers"
>

const sentenceCase = (s: string) => (s === "" ? s : `${s[0]?.toUpperCase()}${s.slice(1)}`)

// ---------------------------------------------------------------------------------------------
// What each type assumes. Plain limits a reviewer checks against the real part, never hedges.

const ELASTIC =
  "Linear elastic, isotropic material: stress above yield is reported as if the material stayed elastic, so a value above yield means the part yields there, not that number."
const NO_CONTACT =
  "No contact: faces meet only where the setup holds or bonds them; parts cannot press on or slide over each other."
const SUPPORTS =
  "Ideal fixtures: a fixed face does not move at all, which is stiffer than a real bolt or clamp and raises stress right beside it."
const STATIC_ASSUMPTIONS = [
  "Linear static: the loads are applied at once and held; no inertia, damping or time effects.",
  "Small displacements: stiffness and loads stay on the undeformed shape, so large rotations, stress stiffening and snap-through are not modelled.",
  ELASTIC,
  NO_CONTACT,
  SUPPORTS,
  "A sharp re-entrant corner has no finite stress: regions the singularity check found are left out of the peak stress and safety factor.",
]
const MODAL_ASSUMPTIONS = [
  "Free vibration about the unloaded shape: no damping, no preload and no stress stiffening.",
  ELASTIC.replace(/: stress above.*$/, "."),
  NO_CONTACT,
  "The frequencies hold for the fixtures as modelled; a real mount that gives a little lowers them.",
]
const BUCKLING_ASSUMPTIONS = [
  "Linear (eigenvalue) buckling of perfect geometry: real parts with imperfections or residual stress buckle at lower loads, so the load factor is an upper bound.",
  "The load factor multiplies every applied load together; it does not model yielding before buckling.",
  NO_CONTACT,
  SUPPORTS,
]
const THERMAL_ASSUMPTIONS = [
  "Constant properties: conductivity, specific heat and expansion are taken at room temperature and do not change with temperature.",
  "No contact conductance: bodies that touch conduct perfectly across their shared faces.",
  "Radiation is modelled only where the setup adds it, and each radiating face sees the surroundings, not other faces.",
  "Film coefficients are as entered: Loadpath does not work them out from the air's flow.",
]

/** The heat through each boundary, W, positive into the part: the report's heat budget table. */
const budgetTable = (
  rows: readonly { readonly name: string; readonly heat: number }[],
): AnalysisSections["numbers"] => ({
  columns: ["Boundary", "Heat (W)", "Direction"],
  rows: rows.map((r) => [r.name, formatNumber(Math.abs(r.heat), 4), r.heat >= 0 ? "in" : "out"]),
})

/** Hides the no-contact limit when the study does model contact. */
/**
 * What a preloaded bolted joint leaves out (assemblies spec 09, PRD decision 5): said whenever a
 * run tightened a bolt, so the report never reads as a validated joint design.
 */
const PRELOAD_ASSUMPTIONS = [
  "Bolt preload is a force applied in a first step and then locked: the tightening torque, thread and under-head friction, embedding, relaxation and the scatter of a real tightening are not modelled.",
  "Each bolt is a beam held rigid to the faces its head and nut bear on: thread stripping, fatigue, bearing on the hole after the joint slips and combined bolt loading are not established; the bolt's strength is judged against its class's proof stress only.",
  "Separation and slip are judged only where the clamped faces are in contact; bonded faces cannot separate in this model, and slip is a friction-limit indicator, not a measured slide.",
]

/**
 * What a nonlinear static run assumes and leaves out (PRD H10), in place of the linear limits it
 * lifts: said whenever a run had plasticity or large deformation.
 */
const PLASTIC_ASSUMPTIONS = [
  "Metal plasticity: von Mises yield with isotropic hardening on the material's true stress-strain curve, as cited; past the curve's last point the stress is held flat.",
  "Monotonic loading: the load rises once (and falls once when unloaded); cyclic loading, the Bauschinger effect and ratcheting are not modelled.",
  "No rate or temperature effects: the curve is the same however fast the load comes and however warm the part is.",
  "No damage or fracture: the material never cracks or tears in the model, so the plastic strain is judged against a limit instead.",
]
const LARGE_DEFORMATION_ASSUMPTIONS = [
  "Large deformation: rotations and the change of shape are followed as the load ramps up in increments; the loads keep their direction (a pressure does not turn with its face).",
]
const NONLINEAR_STEPS =
  "The load is applied in increments of at most a tenth, each converged; the answer was checked again with increments half that size."

const LINEAR_ONLY = new Set<string>([
  "Linear static: the loads are applied at once and held; no inertia, damping or time effects.",
  "Small displacements: stiffness and loads stay on the undeformed shape, so large rotations, stress stiffening and snap-through are not modelled.",
  ELASTIC,
])

/** The linear limits a nonlinear run lifts, replaced by what it assumes instead. */
const withNonlinear = (list: readonly string[], s: StaticResults): readonly string[] => {
  const n = s.nonlinear
  if (n === undefined) return list
  const kept = list.filter(
    (a) =>
      !LINEAR_ONLY.has(a) ||
      (a === ELASTIC && !n.plasticity) ||
      (a.startsWith("Small displacements") && !n.largeDeformation),
  )
  return [
    "Nonlinear static: no inertia, damping or time effects.",
    NONLINEAR_STEPS,
    ...(n.plasticity ? PLASTIC_ASSUMPTIONS : []),
    ...(n.largeDeformation ? LARGE_DEFORMATION_ASSUMPTIONS : []),
    ...kept,
  ]
}

const strain = (v: number): string => `${formatNumber(v * 100, 2)}%`

/** A nonlinear run's rows: the plastic strain against its limit, and what unloading left. */
const nonlinearRows = (s: StaticResults): readonly (readonly [string, string, string])[] => {
  const n = s.nonlinear
  if (n === undefined) return []
  const p = n.plasticStrain
  return [
    ...(p === null
      ? []
      : [
          [
            "Maximum plastic strain",
            p.peak === null ? "None (stays elastic)" : strain(p.peak.value),
            p.peak?.region ?? "",
          ] as const,
          [
            "Plastic strain limit",
            `${strain(p.limit.value)}${p.limit.set ? "" : " (default)"}`,
            "",
          ] as const,
        ]),
    ...(n.unloaded === null
      ? []
      : [
          [
            "Permanent set after unloading",
            `${formatNumber(n.unloaded.permanentSet.value, 3)} mm`,
            n.unloaded.permanentSet.region,
          ] as const,
          ...(n.unloaded.residualStress === null
            ? []
            : [
                [
                  "Residual von Mises stress",
                  `${formatNumber(n.unloaded.residualStress.value)} MPa`,
                  n.unloaded.residualStress.region,
                ] as const,
              ]),
        ]),
  ]
}

const withContact = (list: readonly string[], checks: readonly { id: string }[]) => [
  ...(checks.some((c) => c.id === "contact") ? list.filter((a) => a !== NO_CONTACT) : list),
  ...(checks.some((c) => c.id === "preload") ? PRELOAD_ASSUMPTIONS : []),
]

const NO_NUMBERS = (columns: readonly string[]) => ({ columns, rows: [] })

const PEAK_COLUMNS = ["Quantity", "Value", "Where"] as const

/** The static run's numbers in one table: each value, its limit, and where it is. */
function staticNumbers(s: StaticResults): AnalysisSections["numbers"] {
  const { governing, vonMises: vm, displacement: d, safetyFactor: sf } = s.peaks
  const where = governing?.region ?? ""
  const rows: (readonly [string, string, string])[] = [
    [
      "Maximum von Mises stress",
      vm.value === null ? "None" : `${formatNumber(vm.value)} MPa`,
      where,
    ],
    ...(s.limits.yield === null
      ? []
      : [["Yield strength", `${formatNumber(s.limits.yield)} MPa`, ""] as const]),
    ["Minimum factor of safety", sf.min === null ? "None" : formatFactor(sf.min), where],
    ...(sf.target === null
      ? []
      : [["Target factor of safety", formatNumber(sf.target), ""] as const]),
    [
      "Maximum displacement",
      d.value === null ? "None" : `${formatNumber(d.value, 3)} mm`,
      d.region,
    ],
    ...(s.limits.maxDisplacement === null
      ? []
      : [
          [
            "Displacement limit",
            `${formatNumber(s.limits.maxDisplacement.value, 3)} mm`,
            "",
          ] as const,
        ]),
    ...jointRows(s),
    ...nonlinearRows(s),
  ]
  return { columns: PEAK_COLUMNS, rows }
}

const kN = (n: number) => `${formatNumber(convert("force", n, "N", "kN"), 3)} kN`

/** Each preloaded bolt's tension and clamp force when tightened and after the load, and its joint. */
const jointRows = (s: StaticResults): (readonly [string, string, string])[] =>
  (s.joints ?? []).flatMap((j) => {
    const row = s.connectors?.find((r) => r.name === j.bolt)
    const where = `${j.between[0]} to ${j.between[1]}`
    return [
      ...(row?.bolt?.preload === undefined
        ? []
        : [
            [
              `${j.bolt} tension, tightened then loaded`,
              `${kN(row.bolt.preload.reached)}, ${kN(row.axial)}`,
              "",
            ] as const,
          ]),
      [
        `${j.bolt} clamp force, tightened then loaded`,
        j.clamp === null
          ? "Bonded: not modelled"
          : `${kN(j.clamp.tightened)}, ${kN(Math.max(j.clamp.loaded, 0))}`,
        where,
      ] as const,
      [
        `${j.bolt} joint`,
        `${j.state ?? "cannot open (bonded)"}${j.jointConstant === null ? "" : `, C = ${formatNumber(j.jointConstant, 2)}`}`,
        where,
      ] as const,
    ]
  })

function keyResults(input: ReportModelInput, s: StaticResults): readonly ReportKeyResult[] {
  const { governing, vonMises: vm, displacement: disp, safetyFactor: sf } = s.peaks
  // Both are at the governing point: the stress line names it, the safety line points back to it.
  const at = governing === null ? "" : `, at ${governing.region}`
  const samePlace = governing === null ? "" : ", where the stress peaks"
  // What the run was solved against, not the study's settings now: a stale result stays true.
  const yieldStress = s.limits.yield
  const limit = s.limits.maxDisplacement?.value ?? null
  const stress =
    vm.value === null
      ? "None: every hot spot is a singularity, so there is no trusted peak."
      : `${formatNumber(vm.value)} MPa${yieldStress === null ? "" : ` of ${formatNumber(yieldStress)} MPa yield`}${at}.${vm.trusted ? "" : " Approximate: it did not converge on refinement."}`
  const safety =
    sf.min === null
      ? `None: ${yieldStress === null ? "the material has no yield strength" : "there is no trusted stress"}.`
      : `${formatFactor(sf.min)}${sf.target === null ? ", no target set" : ` against a target of ${formatNumber(sf.target)}`}${samePlace}.`
  const displacement =
    disp.value === null
      ? "None."
      : `${formatNumber(disp.value, 3)} mm${limit === null ? "" : ` of a ${formatNumber(limit, 3)} mm limit`}, at ${disp.region}.`
  return [
    { quantity: "Maximum von Mises stress", line: stress },
    { quantity: "Minimum factor of safety", line: safety },
    { quantity: "Maximum displacement", line: displacement },
  ]
}

const withMagnitude = (v: Vec3) => [v[0], v[1], v[2], Math.hypot(v[0], v[1], v[2])] as const

function reactions(input: ReportModelInput, s: StaticResults): ReportReactions {
  const sum = s.reactions.reduce<Vec3>(
    (a, r) => [a[0] + r.force[0], a[1] + r.force[1], a[2] + r.force[2]],
    [0, 0, 0],
  )
  const f = formatColumn(
    [...s.reactions.map((r) => r.force), sum, s.appliedTotal].flatMap(withMagnitude),
  )
  const cells = (v: Vec3): ForceCells => {
    const [x, y, z, m] = withMagnitude(v)
    return [f(x), f(y), f(z), f(m)]
  }
  // A fixture reads as the tree calls it ("Fixed-1"), else as the summary names it.
  const name = (r: StaticResults["reactions"][number]) =>
    input.snapshot.supports.find((x) => x.id === r.itemId)?.name ?? r.name
  return {
    rows: s.reactions.map((r) => ({ name: name(r), cells: cells(r.force) })),
    sum: cells(sum),
    applied: cells(s.appliedTotal),
  }
}

/** What the report says about a type besides its numbers: its name, units and assumptions. */
type About = Pick<AnalysisSections, "analysis" | "units" | "assumptions">

/** A static solve's key results, reactions and singularities; also thermal stress's static step. */
const staticSections =
  (s: StaticResults, refused: boolean, about: About) =>
  (input: ReportModelInput): AnalysisSections => ({
    ...about,
    numbers: refused ? NO_NUMBERS(PEAK_COLUMNS) : staticNumbers(s),
    keyResults: refused ? "refused" : keyResults(input, s),
    reactions: refused ? null : reactions(input, s),
    singularities: refused
      ? null
      : s.singularities.map((x) => ({
          place: sentenceCase(x.region),
          text: `stress ${x.stress === null ? `grew ${formatGrowth(x.growthPct)} on refinement` : `went ${formatRefinement(x.stress)} (${formatGrowth(x.growthPct)})`}, so it is left out of the peak stress and safety factor. ${tidyNumbers(x.why)} ${tidyNumbers(x.advice)}`,
        })),
    meshStudy:
      refused || s.meshStudy === undefined
        ? null
        : { sentence: formatMeshStudy(s.meshStudy), ...meshStudyTable(s.meshStudy) },
  })

/**
 * Types whose results are their key lines (wave 0). The appendix table is the same lines unless
 * the type gives its own columns.
 */
const keyLines =
  (
    refused: boolean,
    about: About,
    lines: readonly ReportKeyResult[],
    numbers: AnalysisSections["numbers"] = {
      columns: ["Quantity", "Value"],
      rows: lines.map((l) => [l.quantity, l.line]),
    },
  ) =>
  (): AnalysisSections => ({
    ...about,
    keyResults: refused ? "refused" : lines,
    reactions: null,
    singularities: null,
    meshStudy: null,
    numbers: refused ? NO_NUMBERS(numbers.columns) : numbers,
  })

/** A fatigue run's key results: life, safety factor, damage, the cycle, the curve. */
const fatigueKeyLines = (s: SummaryOf<"fatigue">): ReportKeyResult[] => [
  {
    quantity: "Life",
    line: `${sentenceCase(lifeText(s.life))}, at ${s.governing.region}${s.required === null ? "" : `; ${cyclesText(s.required)} required`}.`,
  },
  ...(s.safetyFactor === null
    ? []
    : [
        {
          quantity: "Fatigue safety factor",
          line: `${formatFactor(s.safetyFactor)} against the required life (target ${formatNumber(s.target)}).`,
        },
      ]),
  ...(s.damage === null
    ? []
    : [
        {
          quantity: "Miner's damage",
          line: `${formatNumber(s.damage, 3)} for the required cycles (fails above 1).`,
        },
      ]),
  {
    quantity: "Cycle at the governing spot",
    line: `Amplitude ${formatNumber(s.governing.amplitude)} MPa, mean ${formatNumber(s.governing.mean)} MPa; the curve is read at ${formatNumber(s.governing.equivalent)} MPa.`,
  },
  ...(s.blocks.length > 1
    ? s.blocks.map((b, i) => ({
        quantity: `Block ${i + 1}`,
        line: `${cyclesText(b.cycles)} cycles at ${formatNumber(b.scale)}× the loads, R = ${formatNumber(b.ratio)}: ${b.life === null ? "no damage" : `life ${cyclesText(b.life)} cycles, damage ${formatNumber(b.damage, 3)}`}.`,
      }))
    : []),
  {
    quantity: "S-N curve",
    line: `${s.curve.material}: ${s.curve.conditions} Source: ${s.curve.source}.`,
  },
]

export const REPORT_SECTIONS: SummaryTable<(input: ReportModelInput) => AnalysisSections> = {
  static: (s) =>
    staticSections(s, s.status === "refused", {
      analysis: s.nonlinear === undefined ? "Linear static analysis" : "Nonlinear static analysis",
      units: "mm, N, MPa (N/mm²)",
      assumptions: withNonlinear(withContact(STATIC_ASSUMPTIONS, s.quality.checks), s),
    }),
  modal: (s) =>
    keyLines(
      s.status === "refused",
      {
        analysis: "Frequency analysis (natural modes)",
        units: "mm, Hz",
        assumptions: withContact(MODAL_ASSUMPTIONS, s.quality.checks),
      },
      s.modes.map((m) => ({
        quantity: `Mode ${m.n}`,
        line: `${formatNumber(m.frequency)} Hz: ${m.motion}${m.pairedWith === null ? "" : `, a pair with mode ${m.pairedWith}`}.`,
      })),
      {
        columns: ["Mode", "Frequency (Hz)", "Motion"],
        rows: s.modes.map((m) => [String(m.n), formatNumber(m.frequency), m.motion]),
      },
    ),
  buckling: (s) =>
    keyLines(
      s.status === "refused",
      {
        analysis: "Linear buckling analysis",
        units: "mm, N; load factors multiply the applied loads",
        assumptions: withContact(BUCKLING_ASSUMPTIONS, s.quality.checks),
      },
      s.factors.map((f) => ({
        quantity: `Buckling mode ${f.n}`,
        line: `Load factor ${formatFactor(f.factor)}: ${f.motion}.`,
      })),
      {
        columns: ["Mode", "Load factor", "Motion"],
        rows: s.factors.map((f) => [String(f.n), formatFactor(f.factor), f.motion]),
      },
    ),
  thermal: (s) =>
    keyLines(
      s.status === "refused",
      {
        analysis: "Steady-state thermal analysis",
        units: "mm, °C, W",
        assumptions: THERMAL_ASSUMPTIONS,
      },
      [
        {
          quantity: "Maximum temperature",
          line: `${formatNumber(s.temperature.max.value)} °C, at ${s.temperature.max.region}.`,
        },
        {
          quantity: "Minimum temperature",
          line: `${formatNumber(s.temperature.min.value)} °C, at ${s.temperature.min.region}.`,
        },
        {
          quantity: "Heat balance",
          line: `${formatNumber(s.balance.in, 4)} W in, ${formatNumber(s.balance.out, 4)} W out: they agree within ${formatNumber(s.balance.residualPct, 2)}%.`,
        },
      ],
      budgetTable(s.boundaries),
    ),
  thermalStress: (s) =>
    staticSections(s.static, s.status === "refused", {
      analysis: "Thermal stress analysis",
      units: "mm, N, MPa (N/mm²), °C",
      assumptions: [
        ...THERMAL_ASSUMPTIONS,
        "Thermal expansion is linear, with one coefficient at every temperature.",
        ...withContact(STATIC_ASSUMPTIONS, s.quality.checks),
      ],
    }),
  transientThermal: (s) =>
    keyLines(
      s.status === "refused",
      {
        analysis: "Transient thermal analysis",
        units: "mm, °C, W, s",
        assumptions: [
          ...THERMAL_ASSUMPTIONS,
          "Results are only as fine in time as the time step: faster changes between steps are smoothed out.",
        ],
      },
      [
        {
          quantity: "Maximum temperature",
          line: `${formatNumber(s.temperature.max.value)} °C, at ${s.temperature.max.region}, after ${formatNumber(s.temperature.time)} s.`,
        },
        {
          quantity: "Settled temperature",
          line:
            s.settled === null
              ? "None: nothing lets heat leave, so the part keeps heating."
              : `${formatNumber(s.settled.max)} °C; the run reached ${formatNumber(100 * s.settled.fraction, 3)}% of the way there.`,
        },
        {
          quantity: "Energy balance",
          line: `${formatNumber(s.energy.stored)} J stored against ${formatNumber(s.energy.in - s.energy.out)} J net in: they agree within ${formatNumber(s.energy.residualPct, 2)}%.`,
        },
      ],
      {
        columns: ["Time (s)", "Hottest (°C)", "Coldest (°C)"],
        rows: s.history.map((h) => [
          formatNumber(h.time),
          formatNumber(h.max),
          formatNumber(h.min),
        ]),
      },
    ),
  fatigue: (s) => {
    const refused = s.status === "refused"
    const lines = fatigueKeyLines(s)
    const about: About = {
      analysis: "Fatigue analysis (stress-life, high cycle)",
      units: "mm, N, MPa (N/mm²), cycles",
      assumptions: [
        "Stress-life fatigue from the stresses of one linear static solve, scaled between each cycle's peak and valley.",
        s.blocks.length > 1
          ? "Load spectrum summed by Miner's rule: damage adds linearly whatever the order of the blocks."
          : "Constant amplitude: every cycle has the same peak and valley.",
        `Stress measure: the ${STRESS_MEASURE_WORDS[s.measure]}.`,
        s.curve.meanStress,
        `Marin factors applied: surface ${formatNumber(s.factors.surface, 3)}, size ${formatNumber(s.factors.size, 3)}, load ${formatNumber(s.factors.load, 3)}, reliability ${formatNumber(s.factors.reliability, 3)}, temperature ${formatNumber(s.factors.temperature, 3)}.`,
        NOT_MODELLED,
        ESTIMATE,
        ...withContact(STATIC_ASSUMPTIONS, s.quality.checks),
      ],
    }
    return (input) => ({
      ...staticSections(s.static, refused, about)(input),
      keyResults: refused ? "refused" : lines,
      numbers: refused
        ? NO_NUMBERS(["Quantity", "Value"])
        : { columns: ["Quantity", "Value"], rows: lines.map((l) => [l.quantity, l.line]) },
    })
  },
}
