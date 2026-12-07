import {
  RESULT_EXPORT_FILE,
  type ReportFormat,
  type ReportResult,
  ReportResultSchema,
  type ResultExportFormat,
  type ResultsExported,
  ResultsExportedSchema,
} from "@loadpath/contracts"
import { Option, Schema } from "effect"
import type { ExecResult } from "../protocol/rpc"

/*
 * Exporting from the app: the person picks a report format (report.export) or a results file to
 * share (results.export: an offline HTML viewer, VTU for ParaView, a GIF), the server writes it
 * with the same command agents and the CLI send, and the menu says where it went or why it could
 * not. Pure, so the gallery and tests drive every state without a server.
 */

/** Everything the export menu writes: the report's formats and the results files. */
export type ExportFormat = ReportFormat | ResultExportFormat

export type ExportState =
  | { readonly phase: "idle" }
  | { readonly phase: "choosing" }
  | { readonly phase: "exporting"; readonly format: ExportFormat }
  | { readonly phase: "done"; readonly written: ReportResult | ResultsExported }
  | {
      readonly phase: "failed"
      readonly format: ExportFormat
      readonly message: string
      readonly fix: string
    }

/** Every phase, for the /states gallery (gallery/coverage.ts). */
export const EXPORT_PHASES = {
  idle: true,
  choosing: true,
  exporting: true,
  done: true,
  failed: true,
} as const satisfies Record<ExportState["phase"], true>

type Choice<F extends ExportFormat> = {
  readonly format: F
  readonly label: string
  readonly icon: "printer" | "file-down" | "report" | "part" | "animate"
}

/** The menu's report rows, in order: what each format is called where a person picks it. */
export const FORMAT_CHOICES: readonly Choice<ReportFormat>[] = [
  { format: "pdf", label: "Export as PDF", icon: "printer" },
  { format: "docx", label: "Export as Word document", icon: "file-down" },
  { format: "html", label: "Export as HTML", icon: "report" },
]

/** The menu's results rows, after the report's: files for people without Loadpath. */
export const RESULT_CHOICES: readonly Choice<ResultExportFormat>[] = [
  { format: "viewer", label: "3D viewer for any browser", icon: "part" },
  { format: "vtu", label: "Results for ParaView (VTU)", icon: "file-down" },
  { format: "gif", label: "Deformation animation (GIF)", icon: "animate" },
]

const NAME: { readonly [K in ExportFormat]: string } = {
  pdf: "PDF",
  docx: "Word document",
  html: "HTML file",
  viewer: "3D viewer",
  vtu: "VTU file",
  gif: "animation",
}

const isResultFile = (f: ExportFormat): f is ResultExportFormat =>
  RESULT_CHOICES.some((c) => c.format === f)

/** The one line beside the menu: what is happening, where the file went, or what went wrong. */
export function exportLine(state: ExportState): string | null {
  switch (state.phase) {
    case "idle":
    case "choosing":
      return null
    case "exporting":
      return `Writing the ${NAME[state.format]}`
    case "done": {
      const w = state.written
      return isResultFile(w.format)
        ? `Saved to ${w.path}. ${RESULT_EXPORT_FILE[w.format].opens}`
        : `Saved to ${w.path}`
    }
    case "failed":
      return `${state.message} ${state.fix}`
  }
}

type ExportCommand =
  | { readonly cmd: "report.export"; readonly format: ReportFormat }
  | { readonly cmd: "results.export"; readonly format: ResultExportFormat }

/**
 * Send report.export or results.export for `format` (no path: the server names the file after
 * the part, in the study folder) and turn the reply into the menu's next state.
 */
export async function exportReport(
  exec: (command: ExportCommand) => Promise<ExecResult>,
  format: ExportFormat,
): Promise<ExportState> {
  const res = await exec(
    isResultFile(format) ? { cmd: "results.export", format } : { cmd: "report.export", format },
  )
  if (!res.ok) return { phase: "failed", format, message: res.error.message, fix: res.error.fix }
  const written: Option.Option<ReportResult | ResultsExported> = isResultFile(format)
    ? Schema.decodeUnknownOption(ResultsExportedSchema)(res.value)
    : Schema.decodeUnknownOption(ReportResultSchema)(res.value)
  return Option.match(written, {
    onNone: () => ({
      phase: "failed",
      format,
      message: "The server's reply did not say where the file went.",
      fix: "Export again; if it keeps happening, this is a bug in Loadpath.",
    }),
    onSome: (w) => ({ phase: "done", written: w }),
  })
}
