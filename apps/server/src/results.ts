import {
  commandText,
  type FaceId,
  type LoadpathError,
  type PointProbe,
  type RegionProbe,
  RENDER_VIEWS,
  type RenderResult,
  type PlacedProbe,
  type PlacedRender,
  type ResultsRender,
  type ResultsSnapshot,
  type Selector,
  type Vec3,
  distance,
  formatNumber,
  loadpathError,
} from "@loadpath/contracts"
import {
  type LoadItem,
  type LoadedGeometry,
  type Study,
  checkStudy,
  itemsOf,
  loadDirection,
  loadedGeometry,
  resolveSelector,
  studyTitle,
  targetFaces,
  safetyFactorOf,
} from "@loadpath/study"
import { Result } from "effect"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import {
  type BlobStore,
  type PackedTessellation,
  type TypedArray,
  staleError,
} from "@loadpath/session-core"
import type { Span } from "./pipeline/extremes.ts"
import { type Skin, faceTag, locatePoint, onSkin, sampleAt } from "./pipeline/fields.ts"
import type { Analysis, Solution } from "./pipeline/run.ts"
import { nodeAt, regionAt } from "./pipeline/regions.ts"
import { trustedNamingTolerance } from "./pipeline/singularity.ts"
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
import {
  type SectionField,
  type VolumeFields,
  renderSection,
  volumeArrays,
  volumeOf,
  volumeRef,
} from "./volume.ts"

/** A finished run: the study it solved, its analysis, and the skin published as blobs. */
export interface RunResults {
  /** The study exactly as it was solved; results are stale once the present study differs. */
  readonly study: Study
  readonly analysis: Analysis
  readonly finishedAt: string
  readonly skin: SkinFields | null
  /** The solved volume, for section views and results.list; null when refused. */
  readonly volume: VolumeFields | null
  readonly snapshot: Omit<ResultsSnapshot, "stale" | "staleReason">
  /** The blob group this run's fields are published in, its own, so an earlier run's survive. */
  readonly group: string
  /** Bytes of the published fields: what keeping this run costs. */
  readonly bytes: number
  /** Equal for two runs exactly when their volume meshes are the same, node for node. */
  readonly meshKey: string
}

/** Each run publishes into a group of its own: "results-1", "results-2", ... */
let published = 0

/**
 * A key of a mesh: its node coordinates and element connectivity, hashed exactly (FNV-1a over
 * the bytes), with the counts in front so a collision would also need the same sizes.
 */
export const meshKeyOf = (nodes: Float64Array, elements: Uint32Array): string => {
  let h = 0x811c9dc5
  const mix = (words: Uint32Array) => {
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ (words[i] ?? 0), 0x01000193)
  }
  mix(new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.byteLength / 4))
  mix(elements)
  return `${nodes.length / 3}:${elements.length}:${(h >>> 0).toString(16)}`
}

export interface SkinFields {
  readonly skin: Skin
  readonly vonMises: Float32Array
  readonly displacement: Float32Array
  readonly displacementMagnitude: Float32Array
  readonly principal: Float32Array
  readonly safetyFactor: Float32Array | null
  readonly vonMisesElement: Float32Array
  readonly error: Float32Array
  readonly trusted: Uint8Array
}

/** [min, max] of a field's extremes; [0, 0] when no node qualifies (nothing trusted). */
const spanRange = (span: Span | null): readonly [number, number] =>
  span === null ? [0, 0] : [span.min.value, span.max.value]

/** Publish a finished analysis as blobs and return the results state. */
export const publishResults = (
  blobs: BlobStore,
  analysis: Analysis,
  finishedAt: string,
): RunResults => {
  const study = analysis.ready.study
  const solution = analysis.solution
  published += 1
  const group = `results-${published}`
  if (solution === null) {
    return {
      study,
      analysis,
      finishedAt,
      group,
      bytes: 0,
      meshKey: "",
      skin: null,
      volume: null,
      snapshot: { finishedAt, summary: analysis.summary, skin: null, fields: null, volume: null },
    }
  }
  const { result } = solution.solved
  const { skin, extremes } = solution
  const trusted = new Uint8Array(skin.nodes.length)
  skin.nodes.forEach((n, i) => {
    trusted[i] = solution.trusted[n] ?? 0
  })
  const volume = volumeOf(solution)
  const fields: SkinFields = {
    skin,
    vonMises: onSkin(skin, result.vonMises),
    displacement: onSkin(skin, result.displacement, 3),
    displacementMagnitude: onSkin(skin, solution.displacementMagnitude),
    principal: onSkin(skin, result.principal, 3),
    safetyFactor: solution.safetyFactor === null ? null : onSkin(skin, solution.safetyFactor),
    vonMisesElement: onSkin(skin, solution.vonMisesElement),
    error: onSkin(skin, solution.error),
    trusted,
  }
  const arrays: Record<string, { array: TypedArray; itemSize: number }> = {
    positions: { array: skin.positions, itemSize: 3 },
    indices: { array: skin.indices, itemSize: 3 },
    faceIds: { array: skin.faceIds, itemSize: 1 },
    vonMises: { array: fields.vonMises, itemSize: 1 },
    displacement: { array: fields.displacement, itemSize: 3 },
    displacementMagnitude: { array: fields.displacementMagnitude, itemSize: 1 },
    principal: { array: fields.principal, itemSize: 3 },
    ...(fields.safetyFactor === null
      ? {}
      : { safetyFactor: { array: fields.safetyFactor, itemSize: 1 } }),
    vonMisesElement: { array: fields.vonMisesElement, itemSize: 1 },
    error: { array: fields.error, itemSize: 1 },
    trusted: { array: trusted, itemSize: 1 },
    ...volumeArrays(volume),
  }
  const ids: Readonly<Record<string, string>> = blobs.publish(group, arrays)
  const id = (key: string): string => ids[key] ?? ""
  return {
    study,
    analysis,
    finishedAt,
    group,
    bytes: Object.values(arrays).reduce((n, a) => n + a.array.byteLength, 0),
    meshKey: meshKeyOf(solution.solved.mesh.nodes, solution.solved.mesh.elements),
    skin: fields,
    volume,
    snapshot: {
      finishedAt,
      summary: analysis.summary,
      skin: {
        positions: id("positions"),
        indices: id("indices"),
        faceIds: id("faceIds"),
        vertices: skin.nodes.length,
        triangles: skin.indices.length / 3,
      },
      fields: {
        // Ranges come from the run's extremes: the legend shows the summary's numbers.
        vonMises: {
          blob: id("vonMises"),
          itemSize: 1,
          range: spanRange(extremes.vonMises),
          unit: "MPa",
        },
        displacement: {
          blob: id("displacement"),
          itemSize: 3,
          range: spanRange(extremes.displacement),
          unit: "mm",
        },
        displacementMagnitude: {
          blob: id("displacementMagnitude"),
          itemSize: 1,
          range: spanRange(extremes.displacement),
          unit: "mm",
        },
        principal: {
          blob: id("principal"),
          itemSize: 3,
          range: extremes.principal ?? [0, 0],
          unit: "MPa",
        },
        safetyFactor:
          fields.safetyFactor === null
            ? null
            : {
                blob: id("safetyFactor"),
                itemSize: 1,
                range: spanRange(extremes.safetyFactor),
                unit: "",
              },
        vonMisesElement: {
          blob: id("vonMisesElement"),
          itemSize: 1,
          range: spanRange(extremes.vonMisesElement),
          unit: "MPa",
        },
        error: { blob: id("error"), itemSize: 1, range: spanRange(extremes.error), unit: "" },
        trusted: { blob: id("trusted"), itemSize: 1, range: [0, 1], unit: "" },
      },
      volume: volumeRef(volume, id),
    },
  }
}

// ---------------------------------------------------------------------------------------------
// results.probe

export const noSolution = (): LoadpathError =>
  loadpathError(
    "NoResults",
    "The last run was refused, so there are no result fields to probe or draw.",
    "Fix the problem named in results.summary and run again.",
  )

const vec = (a: readonly number[]): Vec3 => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0]

const nodeStats = (mesh: VolumeMesh, values: Float64Array, of: readonly number[]) => {
  let min = Infinity
  let max = -Infinity
  let sum = 0
  let minNode = of[0] ?? 0
  let maxNode = of[0] ?? 0
  for (const n of of) {
    const value = values[n] ?? 0
    sum += value
    if (value < min) {
      min = value
      minNode = n
    }
    if (value > max) {
      max = value
      maxNode = n
    }
  }
  return {
    min,
    max,
    mean: sum / of.length,
    minAt: nodeAt(mesh, minNode),
    maxAt: nodeAt(mesh, maxNode),
  }
}

const isPoint = (at: PlacedProbe["at"]): at is Vec3 => Array.isArray(at)

const UNITS = { length: "mm", stress: "MPa" } as const

/**
 * Why a stress at `at` is not a real value: the excluded singularity nearest to it, by name.
 * Every untrusted node lies inside one, so a summary without singularities cannot reach here.
 */
const untrustedReason = (results: RunResults, at: Vec3): string => {
  const nearest = results.analysis.summary.singularities.toSorted(
    (a, b) => distance(a.at, at) - distance(b.at, at),
  )[0]
  const where = nearest === undefined ? "an excluded singular region" : nearest.region
  return `Inside the excluded singular region at ${where}: the stress there kept growing when the mesh was refined, so it is not a real value. Read it a short distance away, or follow the singularity advice in results.summary.`
}

/** The node of the containing element nearest the point: its trust is the point's. */
export const nearestNodeOf = (
  mesh: VolumeMesh,
  location: ReturnType<typeof locatePoint>,
  at: Vec3,
): number => {
  if (location.kind === "nearest-node") return location.node
  let best = mesh.elements[10 * location.element] ?? 0
  for (let k = 0; k < 10; k++) {
    const n = mesh.elements[10 * location.element + k] ?? 0
    if (distance(nodeAt(mesh, n), at) < distance(nodeAt(mesh, best), at)) best = n
  }
  return best
}

const withTrust = <A extends object>(
  value: A,
  trusted: boolean,
  results: RunResults,
  at: Vec3,
): (A & { trusted: true }) | (A & { trusted: false; untrustedReason: string }) =>
  trusted
    ? { ...value, trusted: true }
    : { ...value, trusted: false, untrustedReason: untrustedReason(results, at) }

/** Safety factor from a stress value (not interpolated: yield / σ is not linear in σ). */
export const safetyFactorAt = (results: RunResults, vonMises: number): number | null => {
  const strength = results.analysis.summary.limits.yield
  return strength === null ? null : safetyFactorOf(strength, vonMises)
}

export const probe = (
  results: RunResults,
  command: PlacedProbe,
): Result.Result<PointProbe | RegionProbe, LoadpathError> => {
  const solution = results.analysis.solution
  if (solution === null) return Result.fail(noSolution())
  if (isPoint(command.at)) return Result.succeed(pointProbe(results, solution, command.at))
  const geometry = loadedGeometry(results.study)
  if (geometry === null) {
    return Result.fail(
      loadpathError(
        "NoGeometry",
        "The solved study has no geometry.",
        "Import a part and run again.",
      ),
    )
  }
  const selector: Selector = command.at
  return Result.flatMap(
    resolveSelector(selector, { geometry, selections: results.study.selections }),
    (members) =>
      regionProbe(results, solution, [...targetFaces({ selector, members, status: "ok" })]),
  )
}

const pointProbe = (results: RunResults, solution: Solution, at: Vec3): PointProbe => {
  const { mesh, result } = solution.solved
  const geometry = loadedGeometry(results.study)
  const location = locatePoint(mesh, at)
  const sample = (field: Float64Array, width = 1) => sampleAt(mesh, location, field, width)
  const vonMises = sample(result.vonMises)[0] ?? 0
  return withTrust(
    {
      at,
      method: location.kind === "inside" ? "interpolated" : "nearest-node",
      ...(location.kind === "nearest-node"
        ? {
            distance: location.distance,
            note: `The point is outside the part; values are from the nearest node, ${formatNumber(location.distance, 3)} mm away.`,
          }
        : {}),
      region:
        geometry === null
          ? "unknown"
          : regionAt(
              geometry,
              mesh,
              at,
              trustedNamingTolerance(solution.solved.globalSize, solution.assessments),
            ).name,
      vonMises,
      displacement: vec(sample(result.displacement, 3)),
      displacementMagnitude: sample(solution.displacementMagnitude)[0] ?? 0,
      principal: vec(sample(result.principal, 3)),
      safetyFactor: safetyFactorAt(results, vonMises),
      error: sample(solution.error)[0] ?? 0,
      units: UNITS,
    },
    solution.trusted[nearestNodeOf(mesh, location, at)] === 1,
    results,
    at,
  )
}

const regionProbe = (
  results: RunResults,
  solution: Solution,
  faces: FaceId[],
): Result.Result<RegionProbe, LoadpathError> => {
  const { mesh, result } = solution.solved
  const nodes = [...new Set(faces.flatMap((f) => mesh.faceNodeSets[f] ?? []))]
  if (nodes.length === 0) {
    return Result.fail(
      loadpathError(
        "MeshFaceMissing",
        `The solved mesh has no nodes on ${faces.join(", ")}.`,
        "Run the study again after re-importing the geometry.",
      ),
    )
  }
  const trustedNodes = nodes.filter((n) => solution.trusted[n] === 1)
  // With no trusted node left, the statistics cover every node and say they are not real.
  const anyTrusted = trustedNodes.length > 0
  const stressNodes = anyTrusted ? trustedNodes : nodes
  const vm = nodeStats(mesh, result.vonMises, stressNodes)
  const disp = nodeStats(mesh, solution.displacementMagnitude, nodes)
  const sf =
    solution.safetyFactor === null ? null : nodeStats(mesh, solution.safetyFactor, stressNodes)
  const error = nodeStats(mesh, solution.error, stressNodes)
  return Result.succeed(
    withTrust(
      {
        faces,
        nodes: nodes.length,
        vonMises: { min: vm.min, max: vm.max, mean: vm.mean, maxAt: vm.maxAt },
        displacementMagnitude: { min: disp.min, max: disp.max, mean: disp.mean, maxAt: disp.maxAt },
        safetyFactor:
          sf === null ? null : { min: sf.min, max: sf.max, mean: sf.mean, minAt: sf.minAt },
        error: { min: error.min, max: error.max, mean: error.mean, maxAt: error.maxAt },
        excludedNodes: nodes.length - trustedNodes.length,
        note: "Mean is the plain average over the face nodes (not area-weighted).",
        units: UNITS,
      },
      anyTrusted,
      results,
      vm.maxAt,
    ),
  )
}

// ---------------------------------------------------------------------------------------------
// results.render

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
      c.kind === "pressure"
        ? (() => {
            const face = geometry.faces.get(ids[0] ?? ("" as FaceId))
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
  if (skin === null) return Result.fail(noSolution())
  const governing = results.analysis.summary.peaks.governing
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
  if (skin === null || solution === null) return Result.fail(noSolution())
  const surface = {
    positions: skin.skin.positions,
    indices: skin.skin.indices,
    faceIds: skin.skin.faceIds,
  }
  const summary = results.analysis.summary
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
    singularities: summary.singularities.map((s) => ({ at: s.at, stress: s.stress })),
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
