import { type ReportFormat, type ReportResult, ReportResultSchema } from "@loadpath/contracts"
import { Option, Schema } from "effect"
import type { ExecResult } from "../protocol/rpc"

/*
 * Exporting the report from the app: the person picks a format, the server writes it with
 * report.export (the same command agents and the CLI send), and the menu says where it went or
 * why it could not. Pure, so the gallery and tests drive every state without a server.
 */

export type ExportState =
  | { readonly phase: "idle" }
  | { readonly phase: "choosing" }
  | { readonly phase: "exporting"; readonly format: ReportFormat }
  | { readonly phase: "done"; readonly written: ReportResult }
  | {
      readonly phase: "failed"
      readonly format: ReportFormat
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

/** The menu's rows, in order: what each format is called where a person picks it. */
export const FORMAT_CHOICES: readonly {
  readonly format: ReportFormat
  readonly label: string
  readonly icon: "printer" | "file-down" | "report"
}[] = [
  { format: "pdf", label: "Export as PDF", icon: "printer" },
  { format: "docx", label: "Export as Word document", icon: "file-down" },
  { format: "html", label: "Export as HTML", icon: "report" },
]

const NAME: { readonly [K in ReportFormat]: string } = {
  pdf: "PDF",
  docx: "Word document",
  html: "HTML file",
}

/** The one line beside the menu: what is happening, where the file went, or what went wrong. */
export function exportLine(state: ExportState): string | null {
  switch (state.phase) {
    case "idle":
    case "choosing":
      return null
    case "exporting":
      return `Writing the ${NAME[state.format]}`
    case "done":
      return `Saved to ${state.written.path}`
    case "failed":
      return `${state.message} ${state.fix}`
  }
}

/**
 * Send report.export for `format` (no path: the server names the file after the part, in the
 * study folder) and turn the reply into the menu's next state.
 */
export async function exportReport(
  exec: (command: { cmd: "report.export"; format: ReportFormat }) => Promise<ExecResult>,
  format: ReportFormat,
): Promise<ExportState> {
  const res = await exec({ cmd: "report.export", format })
  if (!res.ok) return { phase: "failed", format, message: res.error.message, fix: res.error.fix }
  const written = Schema.decodeUnknownOption(ReportResultSchema)(res.value)
  return Option.match(written, {
    onNone: () => ({
      phase: "failed",
      format,
      message: "The server's reply did not say where the report went.",
      fix: "Export again; if it keeps happening, this is a bug in Loadpath.",
    }),
    onSome: (w) => ({ phase: "done", written: w }),
  })
}
