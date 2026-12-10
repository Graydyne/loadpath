import { Schema } from "effect"
import { writtenFilePath } from "./shared"

/* report.export and its formats. */

export const REPORT_FORMATS = ["html", "pdf", "docx"] as const
export type ReportFormat = (typeof REPORT_FORMATS)[number]

/** Each report format's file extension and media type: one table, so a name never lies. */
export const REPORT_FILE: { readonly [K in ReportFormat]: { ext: string; mime: string } } = {
  html: { ext: ".html", mime: "text/html" },
  pdf: { ext: ".pdf", mime: "application/pdf" },
  docx: {
    ext: ".docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
}

/** The format a file name's extension names, or null when it names none of them. */
export const reportFormatOf = (path: string): ReportFormat | null =>
  REPORT_FORMATS.find((f) => path.toLowerCase().endsWith(REPORT_FILE[f].ext)) ?? null

export const ReportExportSchema = Schema.Struct({
  cmd: Schema.Literal("report.export"),
  path: Schema.optionalKey(
    writtenFilePath(
      'Output file, e.g. "bracket-report.pdf". Default: "<part>-report.<ext>" in the study folder.',
    ),
  ),
  format: Schema.optionalKey(
    Schema.Literals(REPORT_FORMATS).annotate({
      description: '"html", "pdf" or "docx" (Word). Default: the path\'s extension, else "html".',
    }),
  ),
  show: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true: open the report in the user's app, so they see it.",
    }),
  ),
})

export type ReportExport = typeof ReportExportSchema.Type
