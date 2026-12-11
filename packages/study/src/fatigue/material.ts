import {
  type AnalysisOf,
  type AnalysisTable,
  type FatigueData,
  MATERIAL_IDS,
  type Problem,
  commandText,
  formatNumber,
  materialLibrary,
  matchAnalysis,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { Result } from "effect"
import type { Material } from "../model"
import { dutyOf } from "./evaluate"
import { fitRatios } from "./curve"

/*
 * What a fatigue study needs from its material: a stress-life curve with a source, and the
 * ultimate strength the mean-stress line and the surface factor read. A material without them is
 * refused with a fix, never given a guessed curve (docs/specs/DECISIONS.md).
 */

export interface FatigueMaterial {
  readonly name: string
  readonly ultimate: number
  readonly yield: number | null
  readonly data: FatigueData
  /** Where the curve comes from, in words: "MIL-HDBK-5J (2003), Figure 3.6.2.2.8, p. 3-289". */
  readonly source: string
}

/** Library materials that carry a curve, by name: what a refusal offers instead. */
const WITH_CURVES = MATERIAL_IDS.filter((id) => materialLibrary[id].fatigue !== undefined)

const libraryChoices = (): string =>
  listWords(
    WITH_CURVES.slice(0, 4).map((id) => `${materialLibrary[id].name} ("${id}")`),
    "or",
  )

/** The custom material's `fatigue` key, with the values the person must supply from a source. */
const CURVE_EXAMPLE =
  '"fatigue": {"kind": "endurance", "limit": "<S\'e> MPa", "f": <f>, "source": "<book, table and page, or own test data>"}'

/** The material's fatigue data and strengths, or the problem that stops a fatigue run. */
export const fatigueMaterialOf = (m: Material): Result.Result<FatigueMaterial, Problem> => {
  const p = m.properties
  const data = p.fatigue
  if (data === undefined) {
    const custom = "custom" in m.command
    const library = WITH_CURVES[0]
    return Result.fail({
      code: "NoFatigueData",
      severity: "error",
      message: `${p.name} has no fatigue (S-N) data, so its life cannot be estimated; Loadpath does not guess a curve.`,
      fix: custom
        ? `Give the custom material its fatigue data and source, e.g. ${CURVE_EXAMPLE} with "ultimate", from a cited source (ask the person; never invent the values), or choose ${libraryChoices()}.`
        : `Choose a library material with a cited curve, such as ${libraryChoices()}, or a custom material with fatigue data and its source.`,
      ...(custom || library === undefined
        ? {}
        : { command: { cmd: "material.assign", material: library } }),
    })
  }
  if (p.ultimate === undefined)
    return Result.fail({
      code: "NoFatigueData",
      severity: "error",
      message: `${p.name} has fatigue data but no ultimate strength, which the mean-stress line and the surface factor need.`,
      fix: 'Give the material its ultimate strength from the same source, e.g. "ultimate": "620 MPa".',
    })
  const id = m.id
  const cite = id === null ? null : materialLibrary[id].fatigueCitation
  const source =
    data.source ??
    (cite === null || cite.source === null ? "not given" : `${cite.source.short}, ${cite.at}`)
  return Result.succeed({ name: p.name, ultimate: p.ultimate, yield: p.yield, data, source })
}

/** A fatigue study's own pre-solve problems: its material and what it must last. */
const fatigueProblems = (
  analysis: AnalysisOf<"fatigue">,
  materials: readonly Material[],
): readonly Problem[] => {
  const problems: Problem[] = []
  const names = [...new Set(materials.map((m) => m.properties.name))]
  if (names.length > 1)
    problems.push({
      code: "FatigueMaterialsDiffer",
      severity: "error",
      message: `This build judges fatigue for one material, and the study has ${names.length}: ${listWords(names, "and")}.`,
      fix: "Give every body the same material, or study each body's material in its own copy of the study.",
    })
  const [first] = materials
  const found = first === undefined ? null : fatigueMaterialOf(first)
  if (found !== null && Result.isFailure(found)) problems.push(found.failure)
  const fit = found !== null && Result.isSuccess(found) ? fitRatios(found.success.data.curve) : null
  const outside =
    fit === null
      ? []
      : dutyOf(analysis).blocks.filter((b) => b.ratio < fit.min || b.ratio > fit.max)
  const [beyond] = outside
  if (fit !== null && beyond !== undefined && found !== null && Result.isSuccess(found))
    problems.push({
      code: "NoFatigueData",
      severity: "error",
      message: `${found.success.name}'s S-N fit was made from tests at stress ratios ${formatNumber(fit.min)} to ${formatNumber(fit.max)}, and this study cycles at R = ${formatNumber(beyond.ratio)}: the fit says nothing there, and Loadpath does not stretch it.`,
      fix: `Cycle the load within those ratios (study.set analysis {"type": "fatigue", "cycle": {"kind": "ratio", "ratio": ${formatNumber(fit.min)}}}), or use a material whose data cover R = ${formatNumber(beyond.ratio)}.`,
    })
  if (
    analysis.meanStress === "soderberg" &&
    found !== null &&
    Result.isSuccess(found) &&
    found.success.yield === null
  )
    problems.push({
      code: "NoFatigueData",
      severity: "error",
      message: `The Soderberg line needs a yield strength, and ${found.success.name} has none.`,
      fix: `Use the Goodman line: ${commandText({ cmd: "study.set", analysis: { type: "fatigue", meanStress: "goodman" } })}.`,
      command: { cmd: "study.set", analysis: { type: "fatigue", meanStress: "goodman" } },
    })
  if (analysis.blocks.length === 0 && analysis.criteria.minLife === null)
    problems.push({
      code: "NoFatigueCycles",
      severity: "warning",
      message:
        "The study does not say how many cycles the part must last, so its life will be reported but not judged.",
      fix: `Set the required life, e.g. ${commandText({ cmd: "study.set", minLife: "1e6" })}, or a load spectrum.`,
      command: { cmd: "study.set", minLife: "1e6" },
    })
  return problems
}

const NONE = () => () => []

/** Each type's problems from its materials and settings beyond the common checks. */
const ANALYSIS_MATERIAL_PROBLEMS: AnalysisTable<
  (materials: readonly Material[]) => readonly Problem[]
> = {
  static: NONE,
  modal: NONE,
  buckling: NONE,
  thermal: NONE,
  thermalStress: NONE,
  transientThermal: NONE,
  fatigue: (a) => (materials) => fatigueProblems(a, materials),
}

/** The study type's own problems with its materials and settings (fatigue: curve and cycles). */
export const analysisMaterialProblems = (
  analysis: Parameters<typeof matchAnalysis>[0],
  materials: readonly Material[],
): readonly Problem[] => matchAnalysis(analysis, ANALYSIS_MATERIAL_PROBLEMS)(materials)
