import {
  commandText,
  type LoadpathError,
  RENDER_VIEWS,
  type RenderResult,
  type PlacedRender,
  type ResultsRender,
  type Vec3,
  loadpathError,
  singularName,
  staticResultsOf,
} from "@loadpath/contracts"
import {
  type LoadItem,
  type LoadedGeometry,
  type Study,
  checkStudy,
  itemsOf,
  loadDirection,
  loadedGeometry,
  studyTitle,
  targetFaces,
  LOAD_STUDY,
} from "@loadpath/study"
import { Result } from "effect"
import { type PackedTessellation, staleError } from "@loadpath/session-core"
import { faceTag } from "../pipeline/fields.ts"
import {
  boxDiagonal,
  deformationOf,
  hiddenFrom,
  type PlotModel,
  plotModel,
  type ResultFieldKey,
  summaryExtremes,
} from "@loadpath/viewport"
import {
  type RenderOptions,
  renderImage,
  type ViewName,
  viewBasis,
} from "@loadpath/viewport/headless"
import { type SectionField, renderSection } from "../volume.ts"
import { type RunResults, noSolution } from "../results.ts"

/* results.render: the setup, the mesh or a result field drawn headless, as a PNG. */

type Glyph = NonNullable<RenderOptions["glyphs"]>[number]

/** Which way a load acts on the part now; null when its direction gives none. */
const resolvedDirection = (l: LoadItem, geometry: LoadedGeometry): Vec3 | null => {
  const d = loadDirection(l, geometry)
  return d === null || Result.isFailure(d) ? null : d.success.direction.vector
}

/** Fixtures and loads as glyphs on their target faces; the renderer places them where visible. */
const glyphsFor = (study: Study): Glyph[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return []
  const glyphs: Glyph[] = []
  for (const s of itemsOf(study, "support")) {
    if (s.suppressed) continue
    glyphs.push({ kind: "fixture", faces: targetFaces(s.target).map(faceTag) })
  }
  for (const l of itemsOf(study, "load")) {
    if (l.suppressed || l.target === null) continue
    const ids = targetFaces(l.target)
    const c = l.command
    const dir: Vec3 | null =
      // A load normal to its faces pushes into them, and out of them when negative (suction).
      LOAD_STUDY[c.kind].way === "normal"
        ? (() => {
            const first = ids[0]
            const face = first === undefined ? undefined : geometry.faces.get(first)
            const n: Vec3 = face?.kind === "plane" ? face.normal : [0, 0, 1]
            return c.value.value >= 0 ? [-n[0], -n[1], -n[2]] : n
          })()
        : resolvedDirection(l, geometry)
    if (dir === null) continue
    glyphs.push({ kind: "load", faces: ids.map(faceTag), dir })
  }
  return glyphs
}

const setupFaces = (study: Study): number[] => [
  ...new Set(
    study.items
      .filter((i) => !i.suppressed && i.target !== null)
      .flatMap((i) => (i.target === null ? [] : [...targetFaces(i.target)]))
      .map(faceTag),
  ),
]

/** The camera of a render: the view asked for, or with frame "weakest" one that sees that spot. */
const framing = (
  command: PlacedRender,
  study: Study,
  results: RunResults | null,
): Result.Result<{ view: ViewName; focus?: Vec3 }, LoadpathError> => {
  if (command.frame !== "weakest") return Result.succeed({ view: command.view ?? "iso" })
  if (results === null)
    return Result.fail(
      loadpathError(
        "NoResults",
        "The study has not been run yet, so there is no weakest spot to frame.",
        `Run it first: ${commandText({ cmd: "study.run" })}.`,
      ),
    )
  if (results.study !== study) return Result.fail(staleError())
  const skin = results.skin
  if (skin === null) return Result.fail(noSolution(results.analysis.summary))
  const governing = staticResultsOf(results.analysis.summary)?.peaks.governing ?? null
  if (governing === null)
    return Result.fail(
      loadpathError(
        "NoSafetyFactor",
        "The last run has no trusted stress, so it has no weakest spot to frame: every hot spot is a singularity.",
        `Render the whole part (frame "part"), or read why with ${commandText({ cmd: "results.summary" })}.`,
      ),
    )
  const part = { positions: skin.skin.positions, indices: skin.skin.indices }
  const sees = (v: ViewName) => !hiddenFrom(part, governing.at, viewBasis(v).toward)
  const view = command.view ?? RENDER_VIEWS.find(sees) ?? "iso"
  return Result.succeed({ view, focus: governing.at })
}

export const renderInput = (
  command: PlacedRender,
  study: Study,
  tessellation: PackedTessellation | null,
  results: RunResults | null,
): Result.Result<RenderOptions, LoadpathError> =>
  Result.flatMap(framing(command, study, results), (frame) =>
    renderWith(command, study, tessellation, results, {
      ...frame,
      width: command.width ?? 800,
      height: command.height ?? 600,
      title: studyTitle(study),
      background: command.theme ?? "dark",
      // The part stands as the study shows it in the app.
      up: study.geometry.status === "none" ? "+Z" : study.geometry.source.up,
    }),
  )

/** What every render shares: camera, size, title and theme. */
type RenderBase = Pick<
  RenderOptions,
  "view" | "focus" | "width" | "height" | "title" | "background" | "up"
>

const renderWith = (
  command: PlacedRender,
  study: Study,
  tessellation: PackedTessellation | null,
  results: RunResults | null,
  base: RenderBase,
): Result.Result<RenderOptions, LoadpathError> => {
  // The mesh on its own is drawn from the mesh mesh.generate kept (mesh-view.ts), never a run.
  if (command.field === "meshQuality")
    return Result.fail(
      loadpathError(
        "NoResults",
        "Mesh quality is drawn from the mesh made on its own.",
        `Mesh the part first: ${commandText({ cmd: "mesh.generate" })}.`,
      ),
    )
  if (command.field === "setup") {
    if (tessellation === null) {
      return Result.fail(
        loadpathError(
          "NoGeometry",
          "There is no geometry to draw.",
          `Import a part: ${commandText({ cmd: "geometry.import", path: "part.step" })}.`,
        ),
      )
    }
    return Result.succeed({
      ...base,
      surface: {
        positions: tessellation.positions,
        indices: tessellation.indices,
        faceIds: tessellation.faceIds,
      },
      highlightFaces: setupFaces(study),
      glyphs: glyphsFor(study),
      motions: checkStudy(study).flatMap((p) =>
        p.code === "UnderConstrained" ? (p.motions ?? []) : [],
      ),
      plot: null,
    })
  }
  if (results === null) {
    return Result.fail(
      loadpathError(
        "NoResults",
        "The study has not been run yet.",
        `Run it first: ${commandText({ cmd: "study.run" })}.`,
      ),
    )
  }
  if (results.study !== study) return Result.fail(staleError())
  const skin = results.skin
  const solution = results.analysis.solution
  const summary = staticResultsOf(results.analysis.summary)
  if (skin === null || solution === null || summary === null)
    return Result.fail(noSolution(results.analysis.summary))
  const surface = {
    positions: skin.skin.positions,
    indices: skin.skin.indices,
    faceIds: skin.skin.faceIds,
  }
  // "auto" reads the part's size from its CAD tessellation, as the app's automatic scale does.
  const deformation =
    command.deformed === "auto"
      ? deformationOf(
          "auto",
          summary.peaks.displacement.value ?? 0,
          boxDiagonal(tessellation?.positions ?? skin.skin.positions),
        )
      : command.deformed !== undefined && command.deformed > 0
        ? deformationOf(command.deformed, 0, 1)
        : null
  const scale = deformation?.scale ?? null
  const displaced = scale === null ? {} : { displacement: skin.displacement }
  const volume = results.volume
  const clip = command.clip
  /** The section the command asks for, cut from the volume, with the drawn field on it. */
  const sectioned = (field: SectionField) =>
    clip === undefined || volume === null
      ? {}
      : { section: renderSection(clip, skin.skin.positions, volume, field, scale !== null) }
  if (command.field === "mesh")
    return Result.succeed({
      ...base,
      ...displaced,
      ...(scale === null ? {} : { deformScale: scale }),
      ...sectioned({ kind: "none" }),
      surface,
      plot: null,
    })
  const common = {
    positions: skin.skin.positions,
    // The yield the run was solved with, not the study's material now.
    yieldStrength: summary.limits.yield,
    targetSafetyFactor: summary.peaks.safetyFactor.target,
    extremes: summaryExtremes(drawnField(command.field, command), summary.peaks),
    deformation,
    undeformed: command.undeformed === true,
    range: command.range ?? "auto",
    isolate: command.isolate === "singular",
    belowTarget: summary.peaks.safetyFactor.belowTarget,
  }
  // Stress-derived fields carry the trusted mask: excluded singular regions are drawn hatched,
  // kept out of the legend and the Max/Min callouts, and labelled (principle 1).
  const singular = {
    trusted: skin.trusted,
    singularities: summary.singularities.map((s) => ({
      at: s.at,
      name: singularName(s),
      stress: s.stress,
    })),
  }
  const plotted = (plot: PlotModel, field: SectionField) =>
    Result.succeed({ ...base, ...displaced, ...sectioned(field), surface, plot })
  switch (command.field) {
    case "vonMises":
      // Element values: each element's own stress at the node, the largest; no averaging.
      if (command.stress === "element")
        return plotted(
          plotModel({
            ...common,
            ...singular,
            field: "vonMisesElement",
            values: skin.vonMisesElement,
          }),
          volume === null ? { kind: "none" } : { kind: "stress", values: volume.vonMisesElement },
        )
      return plotted(
        plotModel({ ...common, ...singular, field: "vonMises", values: skin.vonMises }),
        volume === null ? { kind: "none" } : { kind: "stress", values: volume.vonMises },
      )
    case "error":
      return plotted(
        plotModel({ ...common, ...singular, field: "error", values: skin.error }),
        volume === null ? { kind: "none" } : { kind: "stress", values: volume.error },
      )
    case "displacement":
      return plotted(
        plotModel({
          ...common,
          field: "displacement",
          values: skin.displacementMagnitude,
          trusted: null,
        }),
        volume === null
          ? { kind: "none" }
          : { kind: "plain", values: volume.displacementMagnitude },
      )
    case "safetyFactor":
      if (skin.safetyFactor === null) {
        return Result.fail(
          loadpathError(
            "NoSafetyFactor",
            "The material has no yield strength, so there is no safety factor to draw.",
            `Assign a material with a yield strength, e.g. ${commandText({ cmd: "material.assign", material: "al-6061-t6" })}, and run again.`,
          ),
        )
      }
      return plotted(
        plotModel({
          ...common,
          ...singular,
          field: command.fos === "belowTarget" ? "belowTarget" : "safetyFactor",
          values: skin.safetyFactor,
        }),
        volume === null || volume.safetyFactor === null
          ? { kind: "none" }
          : { kind: "stress", values: volume.safetyFactor },
      )
    case "damage": {
      if (skin.damage === null)
        return Result.fail(
          loadpathError(
            "NoResults",
            "Only a fatigue study that sets its required life has a damage plot.",
            `Set the cycles it must last, e.g. ${commandText({ cmd: "study.set", minLife: "1e6" })}, and run again.`,
          ),
        )
      return plotted(plotModel({ ...common, ...singular, field: "damage", values: skin.damage }), {
        kind: "none",
      })
    }
    case "principalMax":
    case "principalMin": {
      // P1 is the first of the three sorted principal stresses at each node, P3 the last.
      const k = command.field === "principalMax" ? 0 : 2
      return plotted(
        plotModel({
          ...common,
          ...singular,
          field: command.field,
          values: component(skin.principal, k),
        }),
        volume === null
          ? { kind: "none" }
          : { kind: "stress", values: component(volume.principal, k) },
      )
    }
  }
}

/** Component `k` of a field with three values per node. */
const component = (xyz: Float32Array, k: number): Float32Array =>
  Float32Array.from({ length: xyz.length / 3 }, (_, i) => xyz[i * 3 + k] ?? 0)

/** The plot a render draws: von Mises as element values, a safety factor split at the target. */
const drawnField = (
  field: Exclude<PlacedRender["field"], "mesh" | "setup">,
  options: Pick<PlacedRender, "stress" | "fos">,
): ResultFieldKey =>
  field === "vonMises" && options.stress === "element"
    ? "vonMisesElement"
    : field === "safetyFactor" && options.fos === "belowTarget"
      ? "belowTarget"
      : field

/** Render to PNG with every text drawn on it. Bad input is a bug here, reported as RenderFailed. */
export const render = (options: RenderOptions, field: ResultsRender["field"]) => {
  try {
    const { png, annotations } = renderImage(options)
    return Result.succeed({
      png,
      field,
      view: options.view,
      width: options.width,
      height: options.height,
      annotations,
    })
  } catch (error) {
    return Result.fail(
      loadpathError(
        "RenderFailed",
        `The renderer failed: ${error instanceof Error ? error.message : String(error)}.`,
        "Try another view or size; results.summary still has the numbers.",
      ),
    )
  }
}

type Rendered = Result.Result.Success<ReturnType<typeof render>>

/** The results.render answer: the PNG as base64 plus every text drawn on it. */
export const renderAnswer = ({ png, ...rest }: Rendered): RenderResult => ({
  mimeType: "image/png",
  base64: Buffer.from(png).toString("base64"),
  ...rest,
})
