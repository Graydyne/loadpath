import {
  type Author,
  type JobKind,
  type Progress,
  RUN_STAGES,
  type RunStage,
  percentOf,
  stepWords,
} from "@loadpath/contracts"
import { VERDICT_WORD } from "@loadpath/study"
import { type ActivityItem, atOf, authorOf, idOf } from "./activity"
import { tidyPartRefs } from "./format"
import { stepChanges } from "./history-step"
import { BADGE, capitalise } from "./verdict"

/*
 * The Activity dock's rows, one per thing someone did, in the shape of a tool call: what it did in
 * plain words, how it went, and on request the call itself (the command, its arguments, what it
 * answered). The words are the ones the undo labels use (the history entry's sentence, written by
 * the session when the change was applied), so a row and its Undo always say the same thing.
 */

/** How a row's action went. A failure always carries the session's reason. */
export type ToolStatus =
  | { readonly kind: "running" }
  | { readonly kind: "done" }
  | { readonly kind: "failed"; readonly reason: string }

export type ToolStatusKind = ToolStatus["kind"]

/** The call as the session received it, for the row's disclosure. */
export interface ToolCall {
  /** The session command: "support.add". */
  readonly tool: string
  /** Its arguments, compact ("type: "fixed", target: "holes.root""); null when it took none. */
  readonly args: string | null
  /** What it answered, in words. */
  readonly result: string
}

/** Where a running run is: each stage done, going or still to come. */
export interface RunStep {
  readonly stage: RunStage
  readonly state: "done" | "now" | "next"
  /** How far into the stage now, 0–100; null for stages not going. */
  readonly percent: number | null
}

export interface ToolRow {
  readonly id: string
  readonly at: string
  readonly author: Author | null
  /** What happened, in plain words without the author (the row's glyph names them). */
  readonly words: string
  readonly status: ToolStatus
  readonly call: ToolCall
  /** The run's stages while it is going; null for anything else. */
  readonly steps: readonly RunStep[] | null
}

/** The most rows the dock lists: older ones are still in the study's history and report. */
export const TOOL_ROWS_SHOWN = 120

/** The longest an argument value is shown before it is cut, in characters. */
const ARG_CHARS = 80
/** The most items of a list argument shown before "+N more". */
const ARG_ITEMS = 4

const compactValue = (v: unknown): string => {
  if (Array.isArray(v)) {
    const shown = v.slice(0, ARG_ITEMS).map(compactValue).join(", ")
    return v.length > ARG_ITEMS ? `[${shown}, +${v.length - ARG_ITEMS} more]` : `[${shown}]`
  }
  const text = JSON.stringify(v) ?? String(v)
  return text.length > ARG_CHARS ? `${text.slice(0, ARG_CHARS - 1)}…` : text
}

/** A command's arguments as one line, `cmd` left out: `type: "fixed", target: "holes.root"`. */
export function compactArgs(cmd: { readonly cmd: string }): string | null {
  const pairs = Object.entries(cmd).filter(([k, v]) => k !== "cmd" && v !== undefined)
  return pairs.length === 0 ? null : pairs.map(([k, v]) => `${k}: ${compactValue(v)}`).join(", ")
}

/** A sentence someone else wrote, as a row says it: part paths as names, capital first. */
const said = (text: string): string => capitalise(tidyPartRefs(text).replace(/\.$/, ""))

const DONE: ToolStatus = { kind: "done" }

/** One finished item of the feed as a row. */
export function toolRow(item: ActivityItem): ToolRow {
  const base = { id: idOf(item), at: atOf(item), author: authorOf(item), steps: null }
  switch (item.kind) {
    case "change": {
      // The change without its author, as the session wrote it when it was applied.
      const words = said(item.entry.change)
      return {
        ...base,
        words,
        status: DONE,
        call: { tool: item.entry.cmd.cmd, args: compactArgs(item.entry.cmd), result: words },
      }
    }
    case "run": {
      const s = item.summary
      const word = VERDICT_WORD[s.verdict.outcome]
      const quality = BADGE[s.quality.badge].label.toLowerCase()
      return {
        ...base,
        words: word === null ? "Ran the study" : `Ran the study: ${word.toLowerCase()}`,
        status: DONE,
        call: { tool: "study.run", args: null, result: `${said(s.verdict.headline)}, ${quality}` },
      }
    }
    case "run-failed":
      return {
        ...base,
        words: "Ran the study",
        status: { kind: "failed", reason: said(item.error.message) },
        call: {
          tool: "study.run",
          args: null,
          result: [item.error.message, item.error.fix].filter((t) => t !== "").join(" "),
        },
      }
    case "run-cancelled":
      return {
        ...base,
        words: "Cancelled the run",
        status: DONE,
        call: {
          tool: "study.cancel",
          args: null,
          result: "The study and its last results stay as they were",
        },
      }
    case "report-shown":
      return {
        ...base,
        words: "Opened the report",
        status: DONE,
        call: { tool: "report.export", args: "show: true", result: "The app shows the report" },
      }
    case "moved": {
      if (item.direction === "open")
        return {
          ...base,
          words: "Opened a study",
          status: DONE,
          call: { tool: "study.open", args: null, result: "Opened a study" },
        }
      const changes = stepChanges(
        item.direction === "undo" ? item.entries.toReversed() : item.entries,
      )
      const verb = item.direction === "undo" ? "Undid" : "Redid"
      const what = stepWords(changes, item.by)
      const words = tidyPartRefs(what === null ? `${verb} a change` : `${verb} ${what}`)
      return {
        ...base,
        words,
        status: DONE,
        call: {
          tool: `history.${item.direction}`,
          args: item.entries.length > 1 ? `steps: ${item.entries.length}` : null,
          result: words,
        },
      }
    }
  }
}

/** A job going now, in words: what the running row says. */
const RUNNING_WORDS: Readonly<Record<JobKind, string>> = {
  run: "Running the study",
  sweep: "Running a sweep",
  mesh: "Meshing the part",
  import: "Importing the part",
  open: "Opening a study",
  report: "Writing the report",
}

/** The session command behind each job, for the running row's disclosure. */
const JOB_TOOL: Readonly<Record<JobKind, string>> = {
  run: "study.run",
  sweep: "study.sweep",
  mesh: "mesh.generate",
  import: "geometry.import",
  open: "study.open",
  report: "report.export",
}

/** A stage as its step says it: going, and once it is done. */
export const STAGE_WORDS: Readonly<
  Record<RunStage, { readonly now: string; readonly done: string }>
> = {
  meshing: { now: "Meshing", done: "Meshed" },
  solving: { now: "Solving", done: "Solved" },
  "checking-singularities": { now: "Checking sharp edges", done: "Checked sharp edges" },
  post: { now: "Finishing", done: "Finished" },
}

/** The run's stages from its latest progress: those before it done, its own going, the rest to come. */
export function runSteps(progress: Pick<Progress, "stage" | "withinStage"> | null): RunStep[] {
  const at = progress === null ? 0 : RUN_STAGES.indexOf(progress.stage)
  return RUN_STAGES.map((stage, i) => ({
    stage,
    state: i < at ? "done" : i === at ? "now" : "next",
    percent: i === at ? Math.round((progress?.withinStage ?? 0) * 100) : null,
  }))
}

/** The job going now as the dock's last row, or null when nothing is going. */
export function runningRow(i: {
  readonly kind: JobKind
  readonly by: Author | null
  readonly startedAt: string
  /** The run's latest progress; null before it reports, and for jobs without stages. */
  readonly progress: Progress | null
}): ToolRow {
  const staged = i.kind === "run" || i.kind === "sweep"
  const now = i.progress === null ? null : STAGE_WORDS[i.progress.stage].now
  return {
    id: `running-${i.kind}`,
    at: i.startedAt,
    author: i.by,
    words: RUNNING_WORDS[i.kind],
    status: { kind: "running" },
    call: {
      tool: JOB_TOOL[i.kind],
      args: null,
      result: now === null || i.progress === null ? "Started" : `${now}, ${percentOf(i.progress)}%`,
    },
    steps: staged ? runSteps(i.progress) : null,
  }
}

/** The rows the dock lists: the newest TOOL_ROWS_SHOWN, oldest first, and how many are older. */
export function shownRows(rows: readonly ToolRow[]): {
  readonly rows: readonly ToolRow[]
  readonly older: number
} {
  const older = Math.max(0, rows.length - TOOL_ROWS_SHOWN)
  return { rows: rows.slice(older), older }
}
