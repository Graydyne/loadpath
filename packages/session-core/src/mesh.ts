import {
  commandText,
  type LoadpathError,
  type MeshGenerated,
  type PlacedRender,
  type RenderResult,
  loadpathError,
  progressOf,
  MeshGeneratedSchema,
} from "@loadpath/contracts"
import { type Study, loadedGeometry, meshKey } from "@loadpath/study"
import { Result, Schema } from "effect"
import { startJob } from "./jobs.ts"
import { type Call, type Core, type KeptMesh, type Outcome, attempt } from "./state.ts"

/*
 * mesh.generate: the study's mesh on its own, as the session's job. The mesh is kept with the key
 * of the study it was made for (`meshKey`), so the app can draw it before any results and say
 * when the setup has moved on; the solver keeps it too, so the next run of the same setup does
 * not mesh again.
 */

const noGeometry = (): LoadpathError =>
  loadpathError(
    "NoGeometry",
    "There is no part to mesh.",
    `Import a part first: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
  )

/** The kept mesh when it is the mesh of `study` as it is now. */
const meshOf = (core: Core, study: Study): KeptMesh | null =>
  core.mesh !== null && core.mesh.key === meshKey(study) ? core.mesh : null

/**
 * Mesh the study, or answer with the mesh it already has: the mesh of this very setup would come
 * out the same, byte for byte, so asking again does not mesh again.
 */
export const meshStudy = (core: Core, call: Call): Promise<Outcome<MeshGenerated>> => {
  const study = core.timeline.present
  const geometry = loadedGeometry(study)
  if (geometry === null) return Promise.resolve(Result.fail(noGeometry()))
  const kept = meshOf(core, study)
  if (kept !== null && core.job.state === "idle")
    return Promise.resolve(Result.succeed({ outcome: "alreadyMeshed", mesh: kept.preview.summary }))
  const part = core.assets.of(study)
  if (part === undefined) {
    return Promise.resolve(
      Result.fail(
        loadpathError(
          "NoGeometry",
          "The study's part file is not loaded in this session.",
          `Re-import it: ${commandText({ cmd: "geometry.import", path: study.geometry.status === "none" ? "part.step" : study.geometry.source.path })}.`,
        ),
      ),
    )
  }
  return startJob(core, {
    kind: "mesh",
    answers: Schema.is(MeshGeneratedSchema),
    key: "",
    call,
    work: async (scope) => {
      const workDir = await scope.dir()
      const meshed = await attempt(
        core.platform.solver.mesh({
          study,
          geometry,
          part,
          workDir,
          onProgress: (stage, within) => scope.progress(progressOf(stage, within)),
        }),
        scope.signal,
      )
      if (Result.isFailure(meshed)) return Result.fail(meshed.failure)
      const preview = meshed.success
      core.mesh = { key: meshKey(study), preview, snapshot: preview.publish() }
      core.changed()
      return Result.succeed({ outcome: "meshed", mesh: preview.summary })
    },
  })
}

/** results.render "meshQuality": the kept mesh coloured by element quality. */
export const renderMesh = (core: Core, command: PlacedRender): Outcome<RenderResult> => {
  const kept = core.mesh
  if (kept === null)
    return Result.fail(
      loadpathError(
        "NoResults",
        "There is no mesh to draw yet.",
        `Mesh the part first: ${commandText({ cmd: "mesh.generate" })}.`,
      ),
    )
  return kept.preview.render(command)
}

/** The snapshot's `mesh.generated` parts: the kept mesh and the key it was made for. */
export const generatedMesh = (
  core: Core,
): { key: string; snapshot: KeptMesh["snapshot"] } | null =>
  core.mesh === null ? null : { key: core.mesh.key, snapshot: core.mesh.snapshot }
