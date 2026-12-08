import {
  type StaticResults,
  type SummaryTable,
  formatColumn,
  formatFactor,
  formatGrowth,
  formatRefinement,
  formatNumber,
  tidyNumbers,
} from "@loadpath/contracts"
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
  "keyResults" | "reactions" | "singularities" | "meshStudy"
>

const sentenceCase = (s: string) => (s === "" ? s : `${s[0]?.toUpperCase()}${s.slice(1)}`)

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

/** A static solve's key results, reactions and singularities; also thermal stress's static step. */
const staticSections =
  (s: StaticResults, refused: boolean) =>
  (input: ReportModelInput): AnalysisSections => ({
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

/** No solver writes these types yet (wave 0): their sections land with their waves. */
const keyLines = (refused: boolean, lines: readonly ReportKeyResult[]) => (): AnalysisSections => ({
  keyResults: refused ? "refused" : lines,
  reactions: null,
  singularities: null,
  meshStudy: null,
})

export const REPORT_SECTIONS: SummaryTable<(input: ReportModelInput) => AnalysisSections> = {
  static: (s) => staticSections(s, s.status === "refused"),
  modal: (s) =>
    keyLines(
      s.status === "refused",
      s.modes.map((m) => ({
        quantity: `Mode ${m.n}`,
        line: `${formatNumber(m.frequency)} Hz: ${m.motion}${m.pairedWith === null ? "" : `, a pair with mode ${m.pairedWith}`}.`,
      })),
    ),
  buckling: (s) =>
    keyLines(
      s.status === "refused",
      s.factors.map((f) => ({
        quantity: `Buckling mode ${f.n}`,
        line: `Load factor ${formatFactor(f.factor)}: ${f.motion}.`,
      })),
    ),
  thermal: (s) =>
    keyLines(s.status === "refused", [
      {
        quantity: "Maximum temperature",
        line: `${formatNumber(s.temperature.max.value)} °C, at ${s.temperature.max.region}.`,
      },
      {
        quantity: "Minimum temperature",
        line: `${formatNumber(s.temperature.min.value)} °C, at ${s.temperature.min.region}.`,
      },
    ]),
  thermalStress: (s) => staticSections(s.static, s.status === "refused"),
  transientThermal: (s) =>
    keyLines(s.status === "refused", [
      {
        quantity: "Maximum temperature",
        line: `${formatNumber(s.temperature.max.value)} °C, at ${s.temperature.max.region}, after ${formatNumber(s.temperature.time)} s.`,
      },
    ]),
  fatigue: (s) =>
    keyLines(s.status === "refused", [
      {
        quantity: "Shortest life",
        line:
          s.life.min === null
            ? "Beyond the curve's data everywhere."
            : `About ${formatNumber(s.life.min.value)} cycles, at ${s.life.min.region}.`,
      },
    ]),
}
