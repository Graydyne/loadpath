import { Schema } from "effect"
import { writtenFilePath } from "../shared"

/* results.export: the solved run as a file for another program. */

/**
 * What results.export writes: "viewer", one HTML file anyone can open and orbit with no server or
 * network; "vtu", the solved mesh and fields for ParaView; "gif", the deformation looping.
 */
export const RESULT_EXPORT_FORMATS = ["viewer", "vtu", "gif"] as const
export type ResultExportFormat = (typeof RESULT_EXPORT_FORMATS)[number]

/** Each export format's file extension and media type. */
export const RESULT_EXPORT_FILE: {
  readonly [K in ResultExportFormat]: {
    readonly ext: string
    readonly mime: string
    /** What opens the file, in words. */
    readonly opens: string
  }
} = {
  viewer: { ext: ".html", mime: "text/html", opens: "Opens in any web browser, offline." },
  vtu: { ext: ".vtu", mime: "application/xml", opens: "Opens in ParaView or any VTK reader." },
  gif: { ext: ".gif", mime: "image/gif", opens: "Plays in any browser, chat or slide." },
}

/** The export format a file name's extension names, or null when it names none of them. */
export const resultExportFormatOf = (path: string): ResultExportFormat | null =>
  RESULT_EXPORT_FORMATS.find((f) => path.toLowerCase().endsWith(RESULT_EXPORT_FILE[f].ext)) ?? null

/** The result plots an animation can show. */
export const EXPORT_PLOTS = ["vonMises", "displacement", "safetyFactor", "plasticStrain"] as const

export const ResultsExportSchema = Schema.Struct({
  cmd: Schema.Literal("results.export"),
  format: Schema.Literals(RESULT_EXPORT_FORMATS).annotate({
    description:
      '"viewer": one HTML file with the mesh, fields, legend and verdict, opened in any browser with no server; "vtu": mesh and fields for ParaView; "gif": the deformation as a looping animation.',
  }),
  path: Schema.optionalKey(
    writtenFilePath('Output file. Default: "<part>-results.<ext>" in the study folder.'),
  ),
  field: Schema.optionalKey(
    Schema.Literals(EXPORT_PLOTS).annotate({
      description: 'gif only: the plot on the moving part (default "vonMises").',
    }),
  ),
}).check(
  Schema.makeFilter(
    (e) =>
      e.field === undefined ||
      e.format === "gif" ||
      `field chooses the animation's plot; the ${e.format} file has every field. Leave it out.`,
  ),
)
export type ResultsExport = typeof ResultsExportSchema.Type
