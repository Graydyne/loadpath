import { Schema } from "effect"

/*
 * diagnostics.report (WB-report): a draft GitHub issue for the person to file. It gathers the
 * toolchain, the last failing command and its error, and the mesher and solver log tails, with
 * home paths, the user name and token contents removed. It sends nothing anywhere: the answer is
 * a link (or a file) the person opens and files themselves.
 */

/** Where drafts are filed: the person opens this, reads the draft and presses Submit. */
export const ISSUE_TRACKER_NEW = "https://github.com/Graydyne/loadpath/issues/new"

/** What a draft may carry beyond the text, each only when asked for. */
export const DIAGNOSTICS_INCLUDES = ["step"] as const
export type DiagnosticsInclude = (typeof DIAGNOSTICS_INCLUDES)[number]

export const DiagnosticsReportSchema = Schema.Struct({
  cmd: Schema.Literal("diagnostics.report"),
  what: Schema.NonEmptyString.annotate({
    description: "The issue's title: what went wrong.",
  }),
  include: Schema.optionalKey(
    Schema.Array(Schema.Literals(DIAGNOSTICS_INCLUDES)).annotate({
      description: '["step"]: add the part\'s STEP file, only if the person agrees.',
    }),
  ),
})
export type DiagnosticsReport = typeof DiagnosticsReportSchema.Type
