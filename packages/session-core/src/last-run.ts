import {
  type LastRun,
  LastRunSchema,
  type PreviousRun,
  type ResultSummary,
  decodeOrError,
  staticResultsOf,
} from "@loadpath/contracts"
import { type Study, serializeStudy } from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { writeAtomically } from "./write.ts"
import type { Core, Outcome } from "./state.ts"

/*
 * The last run kept with the study (WB-toolchain): its toolchain stamp, trusted peak and which
 * setup it solved. It lives in memory and beside the study file, written on save and read on open,
 * so a rerun on another toolchain, today or after a reopen, can say what changed.
 */

/** The last run, and a key of the setup it solved (never shown; only compared). */
export interface KeptRun extends LastRun {
  readonly setup: string
}

const LAST_RUN_FORMAT = "loadpath.lastrun"

const LastRunFileSchema = Schema.Struct({
  format: Schema.Literal(LAST_RUN_FORMAT),
  version: Schema.Literal(1),
  ...LastRunSchema.fields,
  setup: Schema.String,
})

/** `bracket.loadpath.json` → `bracket.loadpath.toolchain.json`. */
export const lastRunPathOf = (studyPath: string): string =>
  `${studyPath.replace(/\.loadpath\.json$/i, "").replace(/\.json$/i, "")}.loadpath.toolchain.json`

/** cyrb53: a short, stable key of a long text (session-core imports nothing from Node). */
const hash = (text: string): string => {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/**
 * What the solver sees of a study: everything but its name, its history, its design goal and
 * where its part file sits (a saved study names it relative to the file; the part is its sha256).
 */
export const setupKey = (study: Study): string => {
  const geometry =
    study.geometry.status === "none"
      ? study.geometry
      : { ...study.geometry, source: { ...study.geometry.source, path: "" } }
  const { goal: _goal, ...analysis } = study.analysis
  return hash(serializeStudy({ ...study, name: null, history: [], geometry, analysis }))
}

/** The run to keep after `summary` solved `study`. */
export const keptRunOf = (study: Study, summary: ResultSummary): KeptRun => ({
  toolchain: summary.run.toolchain,
  trustedPeak: staticResultsOf(summary)?.peaks.vonMises.value ?? null,
  setup: setupKey(study),
})

/** The kept run as a rerun of `study` compares with it. */
export const previousFor = (kept: KeptRun | null, study: Study): PreviousRun | null =>
  kept === null
    ? null
    : {
        toolchain: kept.toolchain,
        trustedPeak: kept.trustedPeak,
        sameSetup: kept.setup === setupKey(study),
      }

/** Write the kept run beside the study file. */
export const writeLastRun = (
  core: Core,
  studyPath: string,
  kept: KeptRun,
): Promise<Outcome<void>> =>
  writeAtomically(
    core,
    lastRunPathOf(studyPath),
    `${JSON.stringify({ format: LAST_RUN_FORMAT, version: 1, ...kept }, null, 2)}\n`,
  )

/**
 * The run kept beside a study file; null when there is none or it cannot be read: it only words
 * a comparison, so a missing or damaged one never stops a study from opening.
 */
export const readLastRun = async (core: Core, studyPath: string): Promise<KeptRun | null> => {
  const path = lastRunPathOf(studyPath)
  const read = await Effect.runPromise(
    Effect.result(core.platform.files.readFileString(path, "utf8")),
  )
  if (Result.isFailure(read)) return null
  const json = Result.try(() => JSON.parse(read.success) as unknown)
  if (Result.isFailure(json)) return null
  const file = decodeOrError(LastRunFileSchema, json.success, {
    what: path,
    code: "StudyFileInvalid",
  })
  if (Result.isFailure(file)) return null
  const { toolchain, trustedPeak, setup } = file.success
  return { toolchain, trustedPeak, setup }
}
