import {
  ANALYSIS_TITLE,
  type AnalysisSettings,
  type AnalysisTable,
  type AnalysisType,
  type StaticResults,
  type SuggestedFix,
  type SummaryOf,
  type SummaryTable,
  STRESS_MEASURE_WORDS,
  commandText,
  cyclesText,
  lifeText,
  formatFactor,
  formatGrowth,
  formatPercent,
  formatRefinement,
  formatNumber,
  formatVector,
  matchAnalysis,
} from "@loadpath/contracts"
import { magnitude } from "./numbers.ts"

/*
 * How each analysis type reads in text: the lines of its results summary and its criteria. One
 * entry per type, so a new type does not compile until it says how agents and terminals read it.
 * formatSummary and formatSnapshot dispatch through these tables.
 */

/** The command a summary suggests, for agents; only the formatter prints commands. */
export const fixLine = (fix: SuggestedFix): string => `Fix: ${commandText(fix)}`

/** A strain fraction as a percentage: 0.004 → "0.4%". */
const strain = (v: number): string => `${formatNumber(v * 100, 2)}%`

/**
 * A nonlinear run's own lines (PRD H10): what was switched on and how far the load got, the
 * plastic strain against its limit, and what unloading left. Empty for a linear run.
 */
const nonlinearLines = (s: StaticResults): readonly string[] => {
  const n = s.nonlinear
  const lines: string[] = []
  if (s.largeRotation !== undefined) {
    const degrees = (s.largeRotation.value * 180) / Math.PI
    lines.push(
      `Rotation: ${formatNumber(degrees, 2)}° at ${s.largeRotation.region}, past what a small-deflection answer allows (5.7°): run with large deformation.`,
    )
  }
  if (n === undefined) return lines
  const on = [
    ...(n.plasticity ? ["plasticity (isotropic hardening on the material's curve)"] : []),
    ...(n.largeDeformation ? ["large deformation"] : []),
  ]
  lines.push(
    `Nonlinear: ${on.join(" and ")}; ${n.reached >= 1 ? "the whole load was applied" : `stopped at ${formatPercent(n.reached * 100)} of the load`}.`,
  )
  const p = n.plasticStrain
  if (p !== null) {
    const limit = `limit ${strain(p.limit.value)}${p.limit.set ? "" : ", the default"}`
    lines.push(
      p.peak === null
        ? `  plastic strain none: the part stays elastic (${limit})`
        : `  plastic strain ${strain(p.peak.value)} max at ${p.peak.region} ${formatVector(p.peak.at)} (${limit})${p.trusted ? "" : "  NOT TRUSTED"}`,
    )
    if (p.peak !== null)
      lines.push(`  yielded        ${formatPercent(p.yieldedShare * 100)} of the volume`)
    if (p.curveEnd !== null && p.peak !== null && p.peak.value > p.curveEnd)
      lines.push(`  past the curve's last point at ${strain(p.curveEnd)}: see the curveRange check`)
  }
  if (n.unloaded !== null) {
    const set = n.unloaded.permanentSet
    lines.push(`  permanent set  ${formatNumber(set.value, 3)} mm at ${set.region} after unloading`)
    const r = n.unloaded.residualStress
    if (r !== null)
      lines.push(`  residual stress ${formatNumber(r.value)} MPa von Mises at ${r.region}`)
  }
  return lines
}

/** A static solve's peaks, singularities and reactions; also thermal stress's second step. */
const staticLines = (
  s: StaticResults,
  checks: SummaryOf<AnalysisType>["quality"]["checks"],
): readonly string[] => {
  const lines: string[] = []
  const vm = s.peaks.vonMises
  const solverWarned = checks.some((c) => c.id === "solver" && c.status !== "pass")
  const trust = vm.trusted
    ? solverWarned
      ? "  TRUSTED WITH CAVEATS (see the solver check)"
      : ""
    : "  NOT TRUSTED"
  const sf = s.peaks.safetyFactor
  const d = s.peaks.displacement
  lines.push("Peaks:")
  // The peak stress and the lowest safety factor are both at the governing point: one place.
  const weakest = s.peaks.governing
  const where = weakest === null ? "" : ` at ${weakest.region} ${formatVector(weakest.at)}`
  lines.push(
    vm.value === null
      ? "  von Mises      not reported (no trusted peak: see the singularity check)"
      : `  von Mises      ${formatNumber(vm.value)} MPa${where}${trust}`,
  )
  lines.push(
    d.value === null
      ? "  displacement   not reported"
      : `  displacement   ${formatNumber(d.value)} mm at ${d.region} ${formatVector(d.at)}`,
  )
  lines.push(
    sf.min === null
      ? "  safety factor  not available (the material has no yield strength, or no trusted stress)"
      : `  safety factor  ${formatFactor(sf.min)} minimum${sf.target === null ? "" : ` (target ${formatNumber(sf.target)})`}${where}`,
  )
  if (sf.belowTarget !== null)
    lines.push(
      `  below target   ${formatPercent(sf.belowTarget * 100)} of the volume below ${sf.target === null ? "1 (yield; no target set)" : formatNumber(sf.target)}`,
    )
  for (const line of nonlinearLines(s)) lines.push(line)
  if (s.singularities.length > 0) {
    lines.push("Singularities, left out of the peaks:")
    for (const g of s.singularities) {
      lines.push(
        `  ${g.region} (${g.stress === null ? "" : `${formatRefinement(g.stress)}, `}${formatGrowth(g.growthPct)}). ${g.why} ${g.advice}`,
      )
      if (g.fix !== undefined) lines.push(`    ${fixLine(g.fix)}`)
    }
  }
  if (s.reactions.length > 0) {
    lines.push(
      `Reactions: ${s.reactions
        .map(
          (r) => `${r.name} [${r.itemId}] ${formatNumber(r.magnitude)} N ${formatVector(r.force)}`,
        )
        .join("; ")}. Applied total ${formatNumber(magnitude(s.appliedTotal))} N.`,
    )
  }
  const connectors = s.connectors ?? []
  if (connectors.length > 0) {
    lines.push("Connectors (tension + pulled, N; bending N·mm):")
    for (const c of connectors)
      lines.push(
        `  ${c.name} [${c.itemId}] axial ${formatNumber(c.axial)}, shear ${formatNumber(c.shear)}, bending ${formatNumber(c.bending)}${c.bolt === undefined ? "" : c.bolt.inCompression ? ", in compression: not judged" : `, stress ${formatNumber(c.bolt.stress)} MPa, safety factor ${c.safetyFactor === null ? "–" : formatFactor(c.safetyFactor)} against ${formatNumber(c.bolt.limit)} MPa`}`,
      )
  }
  return lines
}

const temperatureLine = (t: SummaryOf<"thermal">["temperature"]): string =>
  `  temperature    ${formatNumber(t.max.value)} °C max at ${t.max.region}, ${formatNumber(t.min.value)} °C min at ${t.min.region}`

/** A fatigue run's own lines: life, safety factor, damage, the cycle and the factors. */
const fatigueLines = (s: SummaryOf<"fatigue">): string[] => {
  const f = s.factors
  return [
    "Fatigue:",
    `  life           ${lifeText(s.life)} at ${s.governing.region}${s.required === null ? "" : ` (required ${cyclesText(s.required)})`}`,
    ...(s.safetyFactor === null
      ? []
      : [
          `  safety factor  ${formatFactor(s.safetyFactor)} (fatigue, target ${formatNumber(s.target)})`,
        ]),
    ...(s.damage === null || s.blocks.length < 2
      ? []
      : [`  damage         ${formatNumber(s.damage, 3)} (Miner's sum, fails above 1)`]),
    `  cycle          amplitude ${formatNumber(s.governing.amplitude)} MPa, mean ${formatNumber(s.governing.mean)} MPa (${STRESS_MEASURE_WORDS[s.measure]}); curve read at ${formatNumber(s.governing.equivalent)} MPa`,
    `  factors        surface ${formatNumber(f.surface, 3)}, size ${formatNumber(f.size, 3)}, load ${formatNumber(f.load, 3)}, reliability ${formatNumber(f.reliability, 3)}, temperature ${formatNumber(f.temperature, 3)}`,
    `  curve          ${s.curve.material}: ${s.curve.source}`,
  ]
}

/** "W" with a sign that says which way: "+4 W in", "−3.2 W out". */
const heatWords = (w: number): string =>
  w >= 0 ? `${formatNumber(w, 4)} W in` : `${formatNumber(-w, 4)} W out`

/** Where the heat goes: one line per boundary, with its item id for follow-up commands. */
const boundaryLines = (rows: SummaryOf<"thermal">["boundaries"]): string[] => [
  "Where the heat goes:",
  ...rows.map((r) => `  ${r.name} [${r.itemId}] ${heatWords(r.heat)}`),
]

/** A steady heat solve's numbers: peaks, the heat budget and its balance. */
const heatLines = (
  s: Pick<SummaryOf<"thermal">, "temperature" | "heatFlux" | "boundaries" | "balance">,
): string[] => [
  "Peaks:",
  temperatureLine(s.temperature),
  `  heat flux      ${formatNumber(s.heatFlux.max.value)} W/m^2 max at ${s.heatFlux.max.region}`,
  ...boundaryLines(s.boundaries),
  `  balance        ${formatNumber(s.balance.in, 4)} W in, ${formatNumber(s.balance.out, 4)} W out (${formatNumber(s.balance.residualPct, 2)}% apart)`,
]

/** At most 12 rows of a history, evenly picked, the last always: enough to read its shape. */
const thin = <A>(rows: readonly A[]): readonly A[] => {
  if (rows.length <= 12) return rows
  const step = (rows.length - 1) / 11
  return Array.from({ length: 12 }, (_, i) => rows[Math.round(i * step)]).flatMap((r) =>
    r === undefined ? [] : [r],
  )
}

/** Why a refused run has no numbers, in each type's own words. */
const REFUSED_TEXT: { readonly [K in AnalysisType]: string } = {
  static:
    "No stress or safety factor is reported for a refused run. Fix the cause above and run again.",
  modal: "No frequencies are reported for a refused run. Fix the cause above and run again.",
  buckling: "No load factors are reported for a refused run. Fix the cause above and run again.",
  thermal: "No temperatures are reported for a refused run. Fix the cause above and run again.",
  thermalStress:
    "No temperature, stress or safety factor is reported for a refused run. Fix the cause above and run again.",
  transientThermal:
    "No temperatures are reported for a refused run. Fix the cause above and run again.",
  fatigue: "No life is reported for a refused run. Fix the cause above and run again.",
}

/**
 * The type's own lines after the verdict and checks. A refused summary gets one sentence on why
 * there are no numbers.
 */
export const SUMMARY_TEXT: SummaryTable<readonly string[]> = {
  static: (s) =>
    s.status === "refused"
      ? [...nonlinearLines(s), REFUSED_TEXT.static]
      : staticLines(s, s.quality.checks),
  modal: (s) =>
    s.status === "refused"
      ? [REFUSED_TEXT.modal]
      : [
          "Modes:",
          ...s.modes.map(
            (m) =>
              `  ${String(m.n).padEnd(3)} ${formatNumber(m.frequency)} Hz, ${m.motion}${m.pairedWith === null ? "" : ` (a pair with mode ${m.pairedWith})`}`,
          ),
          ...(s.rigidModes.count === 0
            ? []
            : [
                `The supports leave the part free to ${s.rigidModes.motions}: ${s.rigidModes.count} rigid-body modes near 0 Hz were counted and skipped.`,
              ]),
        ],
  buckling: (s) =>
    s.status === "refused"
      ? [REFUSED_TEXT.buckling]
      : [
          "Load factors:",
          ...s.factors.map(
            (f) => `  ${String(f.n).padEnd(3)} ${formatFactor(f.factor)}×, ${f.motion}`,
          ),
          ...(s.reversed.length === 0
            ? []
            : [
                `Reversed loads would buckle it at ${s.reversed.map((r) => `${formatFactor(-r.factor)}×`).join(", ")}.`,
              ]),
          ...s.criticalLoads.map((l) => `  critical ${l.name} [${l.itemId}] ${l.value}`),
        ],
  thermal: (s) => (s.status === "refused" ? [REFUSED_TEXT.thermal] : heatLines(s)),
  thermalStress: (s) =>
    s.status === "refused"
      ? [REFUSED_TEXT.thermalStress]
      : [
          `Temperatures (stress-free at ${formatNumber(s.referenceTemperature)} °C):`,
          temperatureLine(s.temperature),
          ...(s.heat === null ? [] : boundaryLines(s.heat.boundaries)),
          ...staticLines(s.static, s.quality.checks),
        ],
  transientThermal: (s) =>
    s.status === "refused"
      ? [REFUSED_TEXT.transientThermal]
      : [
          "Peaks:",
          `${temperatureLine(s.temperature)}, hottest at ${formatNumber(s.temperature.time)} s`,
          ...(s.firstExceeds === null
            ? []
            : [
                `  over the limit from ${formatNumber(s.firstExceeds.time)} s at ${s.firstExceeds.region}`,
              ]),
          ...(s.settled === null
            ? ["  settled        never: nothing lets heat leave, so it keeps heating"]
            : [
                `  settled        ${formatNumber(s.settled.max)} °C; the run got ${formatNumber(100 * s.settled.fraction, 3)}% of the way there`,
              ]),
          ...(s.timeConstant === null
            ? []
            : [`  63% of the rise at ${formatNumber(s.timeConstant)} s`]),
          "History (s, max °C, min °C):",
          ...thin(s.history).map(
            (h) => `  ${formatNumber(h.time)}  ${formatNumber(h.max)}  ${formatNumber(h.min)}`,
          ),
          `  energy         ${formatNumber(s.energy.stored)} J stored, ${formatNumber(s.energy.in)} J in, ${formatNumber(s.energy.out)} J out (${formatNumber(s.energy.residualPct, 2)}% apart)`,
        ],
  fatigue: (s) =>
    s.status === "refused"
      ? [REFUSED_TEXT.fatigue]
      : [...fatigueLines(s), ...staticLines(s.static, s.quality.checks)],
}

/** The study's criteria, one phrase each ("safety factor >= 2"); empty when none is set. */
export const CRITERIA_TEXT: AnalysisTable<readonly string[]> = {
  static: ({ criteria: c }) => [
    ...(c.targetSafetyFactor === null
      ? []
      : [`safety factor >= ${formatNumber(c.targetSafetyFactor)}`]),
    ...(c.maxDisplacement === null ? [] : [`displacement <= ${c.maxDisplacement.text}`]),
    ...(c.maxPlasticStrain === undefined || c.maxPlasticStrain === null
      ? []
      : [`plastic strain <= ${strain(c.maxPlasticStrain)}`]),
  ],
  modal: ({ criteria: c }) => [
    ...(c.minFrequency === null ? [] : [`first mode >= ${c.minFrequency.text}`]),
    ...c.avoid.map((b) => `no mode in ${b.from.text}–${b.to.text}`),
  ],
  buckling: ({ criteria: c }) =>
    c.minLoadFactor === null ? [] : [`load factor >= ${formatNumber(c.minLoadFactor)}`],
  thermal: ({ criteria: c }) =>
    c.maxTemperature === null ? [] : [`temperature <= ${c.maxTemperature.text}`],
  thermalStress: ({ criteria: c }) => [
    ...(c.targetSafetyFactor === null
      ? []
      : [`safety factor >= ${formatNumber(c.targetSafetyFactor)}`]),
    ...(c.maxDisplacement === null ? [] : [`displacement <= ${c.maxDisplacement.text}`]),
    ...(c.maxTemperature === null ? [] : [`temperature <= ${c.maxTemperature.text}`]),
  ],
  transientThermal: ({ criteria: c }) =>
    c.maxTemperature === null ? [] : [`temperature <= ${c.maxTemperature.text}`],
  fatigue: (a) => [
    ...(a.blocks.length > 0
      ? [`Miner's damage <= 1 over ${a.blocks.length} blocks`]
      : a.criteria.minLife === null
        ? []
        : [`life >= ${a.criteria.minLife.text} cycles`]),
    ...(a.criteria.targetSafetyFactor === null
      ? []
      : [`fatigue safety factor >= ${formatNumber(a.criteria.targetSafetyFactor)}`]),
  ],
}

/** The study's criteria as phrases ("safety factor >= 2"); empty when none is set. */
export const criteriaPhrases = (analysis: AnalysisSettings): readonly string[] =>
  matchAnalysis(analysis, CRITERIA_TEXT)

/** "Static", "Frequency": the type as a snapshot names it. */
export const analysisTitle = (type: AnalysisType): string => ANALYSIS_TITLE[type]
