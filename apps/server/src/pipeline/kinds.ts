import {
  type AnalysisOf,
  type AnalysisType,
  type LoadpathError,
  matchAnalysis,
} from "@loadpath/contracts"
import type { StepKind } from "@loadpath/solver-calculix"
import { notAvailableError } from "@loadpath/study"
import { Result } from "effect"
import { runBuckling } from "./buckling.ts"
import { runFatigue } from "./fatigue.ts"
import { runModal } from "./modal.ts"
import { runThermal } from "./thermal.ts"
import { runThermalStress } from "./thermal-stress.ts"
import { runTransientThermal } from "./transient-thermal.ts"
import { type Analysis, type AnalysisInput, runStatic } from "./run.ts"

/*
 * How the server runs each analysis type: one entry per type, so a new type does not compile
 * until the server says which solver steps it runs and how. `runAnalysis` dispatches through
 * this table; nothing else in the server compares an analysis type.
 */

interface Pipeline<K extends AnalysisType> {
  /** The adapter steps the type runs, in order, on one mesh. */
  readonly steps: readonly [StepKind, ...StepKind[]]
  /** Whether the singularity re-solve applies: stress results only. */
  readonly singularityCheck: boolean
  /** Mesh, solve, check and summarise; never numbers without their quality block. */
  readonly run: (
    input: AnalysisInput,
    analysis: AnalysisOf<K>,
  ) => Promise<Result.Result<Analysis, LoadpathError>>
}

/** A type this build has no pipeline for: the study check refuses it first, so this is a backstop. */
const notAvailable = (
  _input: AnalysisInput,
  analysis: AnalysisOf<AnalysisType>,
): Promise<Result.Result<Analysis, LoadpathError>> =>
  Promise.resolve(Result.fail(notAvailableError(analysis)))

const PIPELINES: { readonly [K in AnalysisType]: Pipeline<K> } = {
  static: { steps: ["static"], singularityCheck: true, run: runStatic },
  modal: { steps: ["frequency"], singularityCheck: false, run: runModal },
  // The static loads are the reference load the buckling factors multiply.
  buckling: { steps: ["static", "buckle"], singularityCheck: false, run: runBuckling },
  thermal: { steps: ["heat"], singularityCheck: false, run: runThermal },
  // The heat step's temperatures load the static step on the same mesh.
  thermalStress: { steps: ["heat", "static"], singularityCheck: true, run: runThermalStress },
  // Transient heat is the heat step over a time period (08).
  transientThermal: { steps: ["heat"], singularityCheck: false, run: runTransientThermal },
  // Fatigue post-processes a static solve's trusted stress (09).
  fatigue: { steps: ["static"], singularityCheck: true, run: runFatigue },
}

/** Run the study's analysis: the one entry point of the results pipeline. */
export const runAnalysis = (
  input: AnalysisInput,
): Promise<Result.Result<Analysis, LoadpathError>> =>
  matchAnalysis(input.ready.study.analysis, {
    static: (a) => PIPELINES.static.run(input, a),
    modal: (a) => PIPELINES.modal.run(input, a),
    buckling: (a) => PIPELINES.buckling.run(input, a),
    thermal: (a) => PIPELINES.thermal.run(input, a),
    thermalStress: (a) => PIPELINES.thermalStress.run(input, a),
    transientThermal: (a) => PIPELINES.transientThermal.run(input, a),
    fatigue: (a) => PIPELINES.fatigue.run(input, a),
  })
