import { createHash } from "node:crypto"
import { basename } from "node:path"
import {
  type Author,
  type HistoryEntry,
  type MarkupSnapshot,
  type ReportCompany,
  type ResultSummary,
  type VerdictDiff,
  type MutatingCommandName,
  stressCriteriaOf,
} from "@loadpath/contracts"
import type { ReportInput, ReportMaterial, StudyReportInput } from "@loadpath/report"
import { sharedMaterial } from "@loadpath/session-core"
import {
  type Item,
  type Material,
  bodyWords,
  checkStudy,
  implausibleInputs,
  itemSnapshot,
  itemsOf,
  sourceOfMaterial,
  meshDescription,
  setupItem,
  studyTitle,
} from "@loadpath/study"
import type { Analysis } from "./pipeline/run.ts"
import { LOADPATH_VERSION } from "./version.ts"

/*
 * Flattens a solved study into the report builder's input. The report package defines the shape
 * and @loadpath/study writes each row (the app's report page uses the same helpers); this module
 * is the only place the server meets it, so the compiler checks every field.
 */

/** Who last ran a command of this kind, or null if nobody did. */
const lastAuthor = (history: readonly HistoryEntry[], cmd: MutatingCommandName): Author | null =>
  history.findLast((e) => e.cmd.cmd === cmd)?.author ?? null

export interface ReportSources {
  /** The run, including the study exactly as it was solved. */
  readonly analysis: Analysis
  /** The study file text as it would be saved, for the fingerprint in the footer. */
  readonly studyFile: string
  readonly images: Readonly<Record<string, Uint8Array>>
  readonly generatedAt: string
  /** The review notes beside the study, as the session places them now. */
  readonly notes: readonly MarkupSnapshot[]
  /** How this run's verdict differs from the run before it, when one is logged. */
  readonly diff?: VerdictDiff
  /** The summary as the session shows it: judged against the company standards in force. */
  readonly summary: ResultSummary
  /** What the company standards in force print; null when none apply. */
  readonly company: ReportCompany | null
}

const reportMaterial = (material: Material): ReportMaterial => ({
  ...material.properties,
  source: sourceOfMaterial(material),
  createdBy: material.createdBy,
})

export const reportInput = (sources: ReportSources): ReportInput => {
  const { analysis } = sources
  const ready = analysis.ready
  const { study } = ready
  const shared = sharedMaterial(ready)
  const source = study.geometry.status === "none" ? null : study.geometry.source
  const meshSize = study.mesh.size
  const row = (item: Item) => setupItem(itemSnapshot(study, item))
  const snapshot: StudyReportInput = {
    studyName: studyTitle(study),
    partName: source === null ? "Part" : basename(source.path).replace(/\.(step|stp)$/i, ""),
    geometry:
      source === null
        ? null
        : {
            file: source.path,
            sha256: source.sha256,
            createdBy: lastAuthor(study.history, "geometry.import"),
          },
    material: reportMaterial(shared ?? ready.bodies[0].material),
    // Bodies of different materials: one row each, named in words.
    ...(shared === null
      ? {
          bodyMaterials: ready.bodies.map(({ body, material }) => ({
            body: bodyWords(ready.geometry, body.id),
            material: reportMaterial(material),
          })),
        }
      : {}),
    supports: itemsOf(study, "support").map(row),
    loads: itemsOf(study, "load").map(row),
    mesh: {
      description: meshDescription(meshSize.preset ?? meshSize.size.text),
      createdBy: lastAuthor(study.history, "mesh.set"),
      refinements: itemsOf(study, "refine").map(row),
    },
    settings: {
      targetSafetyFactor: stressCriteriaOf(study.analysis)?.targetSafetyFactor ?? null,
      maxDisplacement: stressCriteriaOf(study.analysis)?.maxDisplacement?.value ?? null,
      createdBy: lastAuthor(study.history, "study.set"),
    },
    history: study.history.map((h) => ({
      at: h.at,
      author: h.author,
      text: h.sentence,
    })),
    // The study as solved, so these are the warnings standing when the run started.
    flagged: implausibleInputs(checkStudy(study)),
    file: {
      loadpathVersion: LOADPATH_VERSION,
      studyFileSha256: createHash("sha256").update(sources.studyFile).digest("hex"),
    },
  }
  return {
    snapshot,
    summary:
      sources.diff === undefined ? sources.summary : { ...sources.summary, diff: sources.diff },
    images: sources.images,
    generatedAt: sources.generatedAt,
    notes: sources.notes,
    company: sources.company,
  }
}
