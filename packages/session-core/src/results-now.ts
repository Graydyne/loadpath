import {
  commandText,
  type FaceId,
  type LoadpathError,
  type PlacedProbe,
  type ProbeResult,
  type ResultLocation,
  type SummaryTable,
  type Vec3,
  loadpathError,
  matchSummary,
  staticResultsOf,
} from "@loadpath/contracts"
import { Result } from "effect"
import { type Core, type Outcome, type RunResults, keptResults, resultsNote } from "./state.ts"

/*
 * The last run's results while they still describe the study: what every result read (summary,
 * probe, list, render, the weakest spot, report.export) starts from.
 */

/** No results to read: the study was never run, or (`note`) its saved results were not used. */
const noResults = (note: string | null): LoadpathError =>
  loadpathError(
    "NoResults",
    note ?? "The study has not been run yet.",
    `Run it first: ${commandText({ cmd: "study.run" })}.`,
  )

export const staleError = (): LoadpathError =>
  loadpathError(
    "ResultsStale",
    "The study changed after the last run, so its results no longer describe the current setup.",
    `Run it again: ${commandText({ cmd: "study.run" })}.`,
  )

/** The kept results, refused when there are none or the study changed since they were made. */
export const currentResults = (core: Core): Outcome<RunResults> => {
  const kept = keptResults(core.results)
  if (kept === null) return Result.fail(noResults(resultsNote(core.results)))
  return kept.study === core.timeline.present ? Result.succeed(kept) : Result.fail(staleError())
}

export const probeResults = (core: Core, command: PlacedProbe): Outcome<ProbeResult> =>
  Result.flatMap(currentResults(core), (r) => r.solved.probe(command))

/** A place on the part: a point, the faces to highlight and the place in words. */
export interface Spot {
  readonly at: Vec3
  readonly faces: readonly FaceId[]
  readonly place: string
}

/**
 * Where a named spot of the last run is ("weakest", "max"): the one resolver behind view.focus,
 * selection.set and results.probe.
 */
export const resultSpot = (core: Core): Outcome<Spot> =>
  // The trusted stress peak is where the part is weakest: the same governing point.
  Result.flatMap(currentResults(core), (r) => {
    const g = staticResultsOf(r.solved.summary)?.peaks.governing ?? null
    return g === null
      ? Result.fail(
          loadpathError(
            "NoSafetyFactor",
            "The last run has no trusted stress, so it has no weakest spot to show: every hot spot is a singularity.",
            `Show a singularity by its faces instead, or read why with ${commandText({ cmd: "results.summary" })}.`,
          ),
        )
      : Result.succeed({ at: g.at, faces: g.faces, place: g.region })
  })

/** Where a heat run's hottest point is, from its summary; null for a run that solved no heat. */
const HOTTEST: SummaryTable<ResultLocation | null> = {
  static: () => null,
  modal: () => null,
  buckling: () => null,
  thermal: (s) => s.temperature.max,
  thermalStress: () => null,
  transientThermal: (s) => s.temperature.max,
  fatigue: () => null,
}

/**
 * The "max" spot of the last run: the trusted stress peak, or for a heat run alone (no stress)
 * its hottest point.
 */
export const maxSpot = (core: Core): Outcome<Spot> =>
  Result.flatMap(currentResults(core), (r) => {
    const hot = matchSummary(r.solved.summary, HOTTEST)
    return hot === null
      ? resultSpot(core)
      : Result.succeed({ at: hot.at, faces: [], place: hot.region })
  })
