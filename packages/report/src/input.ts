import type { Author, MarkupSnapshot, ReportCompany, ResultSummary } from "@loadpath/contracts"
import type { SetupItem } from "@loadpath/study"

/** One fixture, load or mesh control as the report shows it (built by @loadpath/study `setupItem`). */
export type ReportSetupItem = SetupItem

/** One change in the study's history, in words and without its author. */
export interface ReportHistoryEntry {
  readonly at: string
  readonly author: Author
  readonly text: string
}

/** The material as the report prints it: MPa, tonne/mm³; yield null when unknown. */
export interface ReportMaterial {
  readonly name: string
  readonly E: number
  readonly nu: number
  readonly density: number
  readonly yield: number | null
  readonly printed: boolean
  readonly source: string
  readonly createdBy: Author
}

/**
 * Everything the report needs from the study, flattened by the server (from the solved study) or
 * the app (from its snapshot). Mesh statistics come from `ResultSummary.mesh`, not from here.
 */
export interface StudyReportInput {
  readonly studyName: string
  readonly partName: string
  /** Null before a part is imported. */
  readonly geometry: {
    readonly file: string
    readonly sha256: string
    readonly createdBy: Author | null
  } | null
  /** Null before a material is assigned. */
  readonly material: ReportMaterial | null
  /**
   * Each body's material, when the bodies differ (assemblies spec 01): one row each, in place of
   * `material`'s. Absent for one material.
   */
  readonly bodyMaterials?: readonly { readonly body: string; readonly material: ReportMaterial }[]
  readonly supports: readonly ReportSetupItem[]
  readonly loads: readonly ReportSetupItem[]
  readonly mesh: {
    /** e.g. "Automatic", "Fine", "2 mm elements" (@loadpath/study `meshDescription`). */
    readonly description: string
    /** Null when the default mesh settings were never changed. */
    readonly createdBy: Author | null
    readonly refinements: readonly ReportSetupItem[]
  }
  readonly settings: {
    readonly targetSafetyFactor: number | null
    /** Displacement limit in mm. */
    readonly maxDisplacement: number | null
    /** Null when no one set a target or limit. */
    readonly createdBy: Author | null
  }
  readonly history: readonly ReportHistoryEntry[]
  /**
   * Inputs flagged as implausible when the run started and left as they were (spec 51): "E is
   * 68.9 MPa…", so a reviewer sees them beside the numbers. Empty when none were.
   */
  readonly flagged: readonly string[]
  /** What the exported file's footer fingerprints; null on screen, where there is no file. */
  readonly file: { readonly loadpathVersion: string; readonly studyFileSha256: string } | null
}

/** Image keys the report lays out in order; any other keys follow with their key as caption. */
export const KNOWN_IMAGES = ["vonMises", "displacement", "safetyFactor", "setup"] as const

export interface ReportInput {
  readonly snapshot: StudyReportInput
  readonly summary: ResultSummary
  /** PNG bytes keyed by view, e.g. { vonMises, displacement, setup } from results.render. */
  readonly images: Readonly<Record<string, Uint8Array>>
  /** ISO 8601 timestamp; passed in so the same input always gives the same file. */
  readonly generatedAt: string
  /** The review notes beside the study, placed as they are now; the open ones are reported. */
  readonly notes: readonly MarkupSnapshot[]
  /** What the company standards in force print: company, document number, a signature line. */
  readonly company: ReportCompany | null
}

/** What the model needs: a report input whose study may not have been run yet (the app's page). */
export type ReportModelInput = Omit<ReportInput, "summary"> & {
  readonly summary: ResultSummary | null
}

/** Thrown for input the report cannot show truthfully. Carries an agent-actionable fix. */
export class ReportInputError extends Error {
  readonly code = "InvalidReportInput"
  constructor(
    message: string,
    readonly fix: string,
  ) {
    super(message)
    this.name = "ReportInputError"
  }
}
