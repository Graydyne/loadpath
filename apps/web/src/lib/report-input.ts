import { type Author, reportCompany, stressCriteriaOf } from "@loadpath/contracts"
import type { ReportModelInput } from "@loadpath/report"
import { implausibleInputs, materialSource, meshDescription, setupItem } from "@loadpath/study"
import type { StudySnapshot } from "../protocol"
import { geometryName, studyName } from "./study-view"

/*
 * The snapshot as the report model's input, so the report page renders the same model as the
 * exported file. Rows come from @loadpath/study's helpers, which the server's export uses too.
 */

const lastAuthor = (snap: StudySnapshot, cmd: string): Author | null =>
  snap.history.findLast((h) => h.cmd.cmd === cmd)?.author ?? null

export function reportInputOf(snap: StudySnapshot): ReportModelInput {
  const g = snap.geometry
  const file = geometryName(snap)
  const m = snap.material
  const items = (kind: "support" | "load" | "refine") =>
    snap.items.filter((i) => i.kind === kind).map(setupItem)
  return {
    snapshot: {
      studyName: studyName(snap),
      partName: file?.replace(/\.(step|stp)$/i, "") ?? "No part",
      geometry:
        g.status === "loaded" && file !== null
          ? { file, sha256: g.sha256, createdBy: lastAuthor(snap, "geometry.import") }
          : null,
      material: m === null ? null : { ...m, source: materialSource(m.id) },
      supports: items("support"),
      loads: items("load"),
      mesh: {
        description: meshDescription(snap.mesh.size),
        createdBy: lastAuthor(snap, "mesh.set"),
        refinements: items("refine"),
      },
      settings: {
        targetSafetyFactor: stressCriteriaOf(snap.analysis)?.targetSafetyFactor ?? null,
        maxDisplacement: stressCriteriaOf(snap.analysis)?.maxDisplacement?.value ?? null,
        createdBy: lastAuthor(snap, "study.set"),
      },
      history: snap.history.map((h) => ({ at: h.at, author: h.author, text: h.change })),
      flagged: implausibleInputs(snap.problems),
      file: null,
    },
    summary: snap.results?.summary ?? null,
    images: {},
    generatedAt: snap.results?.finishedAt ?? new Date(0).toISOString(),
    notes: snap.markups,
    company: reportCompany(snap.standards.inForce),
  }
}
