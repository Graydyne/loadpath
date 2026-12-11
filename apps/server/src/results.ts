import {
  type LoadpathError,
  type ResultSummary,
  type ResultsSnapshot,
  type SummaryTable,
  type Vec3,
  commandText,
  distance,
  loadpathError,
  matchSummary,
  staticResultsOf,
} from "@loadpath/contracts"
import { SAFETY_FACTOR_CAP, type Study, safetyFactorOf } from "@loadpath/study"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { type BlobStore, type TypedArray } from "@loadpath/session-core"
import type { Span } from "./pipeline/extremes.ts"
import { type Skin, locatePoint, onSkin, onSkinByBody } from "./pipeline/fields.ts"
import type { Analysis } from "./pipeline/run.ts"
import type { HeatSolution } from "./pipeline/heat-core.ts"
import { nodeAt } from "./pipeline/regions.ts"
import { type VolumeFields, volumeArrays, volumeOf, volumeRef } from "./volume.ts"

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
  /** A heat solve's temperature and heat flux on `skin` (or on `heatSkin` when there is no stress skin). */
  readonly heat: HeatOnSkin | null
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
const meshKeyOf = (nodes: Float64Array, elements: Uint32Array): string => {
  let h = 0x811c9dc5
  const mix = (words: Uint32Array) => {
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ (words[i] ?? 0), 0x01000193)
  }
  mix(new Uint32Array(nodes.buffer, nodes.byteOffset, nodes.byteLength / 4))
  mix(elements)
  return `${nodes.length / 3}:${elements.length}:${(h >>> 0).toString(16)}`
}

interface SkinFields {
  readonly skin: Skin
  readonly vonMises: Float32Array
  readonly displacement: Float32Array
  readonly displacementMagnitude: Float32Array
  readonly principal: Float32Array
  readonly safetyFactor: Float32Array | null
  readonly vonMisesElement: Float32Array
  readonly error: Float32Array
  readonly trusted: Uint8Array
  /** Equivalent plastic strain in percent, as plotted; null on a run without plasticity. */
  readonly plasticStrain: Float32Array | null
  /** A fatigue run's Miner's sum per skin vertex; null for any other run. */
  readonly damage: Float32Array | null
}

/** [min, max] of a skin field over its trusted vertices; [0, 0] when none is. */
const trustedRange = (values: Float32Array, trusted: Uint8Array): readonly [number, number] => {
  let lo = Number.POSITIVE_INFINITY
  let hi = Number.NEGATIVE_INFINITY
  values.forEach((v, i) => {
    if (trusted[i] !== 1) return
    lo = Math.min(lo, v)
    hi = Math.max(hi, v)
  })
  return lo > hi ? [0, 0] : [lo, hi]
}

/** A heat solve's fields on the skin it is drawn on (the stress skin, else its own). */
interface HeatOnSkin {
  readonly skin: Skin
  readonly temperature: Float32Array
  readonly heatFlux: Float32Array
  /** °C per node and W/m² per node: what probes and lists read. */
  readonly solution: HeatSolution
}

const rangeOf = (values: Float64Array): readonly [number, number] => {
  let [lo, hi] = [Infinity, -Infinity]
  for (const v of values) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return Number.isFinite(lo) ? [lo, hi] : [0, 0]
}

/** Publish a heat solve's fields on `skin`; their blob ids and refs. */
const heatArrays = (heat: HeatSolution, skin: Skin) => {
  const temperature = onSkin(skin, heat.temperature)
  const heatFlux = onSkin(skin, heat.heatFlux)
  return {
    onSkin: { skin, temperature, heatFlux, solution: heat },
    arrays: {
      temperature: { array: temperature, itemSize: 1 },
      heatFlux: { array: heatFlux, itemSize: 1 },
    },
    refs: (id: (key: string) => string) => ({
      temperature: {
        blob: id("temperature"),
        itemSize: 1,
        range: rangeOf(heat.temperature),
        unit: "°C",
      },
      heatFlux: { blob: id("heatFlux"), itemSize: 1, range: rangeOf(heat.heatFlux), unit: "W/m^2" },
      time: heat.time,
    }),
  }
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
  const heat = analysis.heat ?? null
  if (solution === null) {
    if (heat === null)
      return {
        study,
        analysis,
        finishedAt,
        group,
        bytes: 0,
        meshKey: "",
        skin: null,
        volume: null,
        heat: null,
        snapshot: { finishedAt, summary: analysis.summary, skin: null, fields: null, volume: null },
      }
    // A heat run alone: its own skin with temperature and heat flux, and no stress fields.
    const alone = heatArrays(heat, heat.skin)
    const skin = heat.skin
    const arrays: Record<string, { array: TypedArray; itemSize: number }> = {
      positions: { array: skin.positions, itemSize: 3 },
      indices: { array: skin.indices, itemSize: 3 },
      faceIds: { array: skin.faceIds, itemSize: 1 },
      ...alone.arrays,
    }
    const ids: Readonly<Record<string, string>> = blobs.publish(group, arrays)
    const id = (key: string): string => ids[key] ?? ""
    return {
      study,
      analysis,
      finishedAt,
      group,
      bytes: Object.values(arrays).reduce((n, a) => n + a.array.byteLength, 0),
      meshKey: meshKeyOf(heat.mesh.nodes, heat.mesh.elements),
      skin: null,
      volume: null,
      heat: alone.onSkin,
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
        fields: null,
        volume: null,
        heat: alone.refs(id),
      },
    }
  }
  const { result } = solution.solved
  const { skin, extremes } = solution
  const own = solution.bodyStress
  const trusted = new Uint8Array(skin.nodes.length)
  skin.nodes.forEach((n, i) => {
    trusted[i] = solution.trusted[n] ?? 0
  })
  const volume = volumeOf(solution)
  // Thermal stress: the heat was solved on the stress mesh, node for node, so it shares its skin.
  const withHeat = heat === null ? null : heatArrays(heat, skin)
  const fields: SkinFields = {
    skin,
    vonMises: onSkinByBody(skin, result.vonMises, (b, n) => own?.vonMises[b]?.[n] ?? 0),
    displacement: onSkin(skin, result.displacement, 3),
    displacementMagnitude: onSkin(skin, solution.displacementMagnitude),
    principal: onSkin(skin, result.principal, 3),
    safetyFactor:
      solution.safetyFactor === null
        ? null
        : onSkinByBody(skin, solution.safetyFactor, (b, n) => {
            const strength = own?.yields[b] ?? null
            // A body without a yield is unjudged: the cap, as on a part with no yield at all.
            return strength === null
              ? SAFETY_FACTOR_CAP
              : safetyFactorOf(strength, own?.vonMises[b]?.[n] ?? 0)
          }),
    vonMisesElement: onSkin(skin, solution.vonMisesElement),
    error: onSkin(skin, solution.error),
    trusted,
    plasticStrain:
      solution.plasticStrain === null ? null : onSkin(skin, percent(solution.plasticStrain)),
    damage: solution.fatigue === null ? null : onSkin(skin, solution.fatigue.damage),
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
    ...(fields.plasticStrain === null
      ? {}
      : { plasticStrain: { array: fields.plasticStrain, itemSize: 1 } }),
    ...(fields.damage === null ? {} : { damage: { array: fields.damage, itemSize: 1 } }),
    ...volumeArrays(volume),
    ...(withHeat === null ? {} : withHeat.arrays),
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
    heat: withHeat === null ? null : withHeat.onSkin,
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
        ...(fields.plasticStrain === null
          ? {}
          : {
              plasticStrain: {
                blob: id("plasticStrain"),
                itemSize: 1,
                range: percentRange(spanRange(extremes.plasticStrain)),
                unit: "%",
              },
            }),
        damage:
          fields.damage === null
            ? null
            : {
                blob: id("damage"),
                itemSize: 1,
                range: trustedRange(fields.damage, trusted),
                unit: "",
              },
      },
      volume: volumeRef(volume, id),
      ...(withHeat === null ? {} : { heat: withHeat.refs(id) }),
    },
  }
}

const REFUSED_NO_FIELDS = loadpathError(
  "NoResults",
  "The last run was refused, so there are no result fields to probe or draw.",
  "Fix the problem named in results.summary and run again.",
)

/** A solved run with no stress fields: what it does offer, by type. */
const noFields = (what: string, where: string) =>
  loadpathError(
    "NoResults",
    `A ${what} has no stress or displacement fields to probe or draw.`,
    `Read ${where} in results.summary.`,
  )

/** A heat run alone: temperatures, no stress; probes and lists read stress. */
const heatOnly = (what: string) =>
  loadpathError(
    "NoResults",
    `A ${what} solved temperatures, not stress, so there is no stress or displacement to list or export.`,
    `Read its temperatures with ${commandText({ cmd: "results.probe", at: "max" })} or ${commandText({ cmd: "results.summary" })}, or draw them: ${commandText({ cmd: "results.render", field: "temperature" })}.`,
  )

const NO_FIELDS: SummaryTable<LoadpathError> = {
  static: () => REFUSED_NO_FIELDS,
  modal: () => noFields("frequency study", "its modes (frequency, motion and mass moved for each)"),
  buckling: () =>
    noFields("buckling study", "its load factors, the critical loads and the preload stress"),
  thermal: () => heatOnly("thermal study"),
  thermalStress: () => REFUSED_NO_FIELDS,
  transientThermal: () => heatOnly("transient thermal study"),
  fatigue: () => REFUSED_NO_FIELDS,
}

/** Why the last run has no fields to probe, draw, list or export. */
export const noSolution = (summary: ResultSummary): LoadpathError =>
  summary.status === "refused" ? REFUSED_NO_FIELDS : matchSummary(summary, NO_FIELDS)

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

/** A plastic strain field (fractions) in percent, as the plot and its legend show it. */
const percent = (strain: Float64Array): Float64Array => strain.map((v) => v * 100)

const percentRange = ([lo, hi]: readonly [number, number]): readonly [number, number] => [
  lo * 100,
  hi * 100,
]

/**
 * Why a plastic strain cannot be read: the run had no plasticity, so its material never yielded
 * in the solve. Said by render, probe and list alike.
 */
export const NO_PLASTIC_STRAIN = loadpathError(
  "NoResults",
  "This run has no plastic strain: it was solved without plasticity, so the material stayed elastic.",
  `Turn plasticity on with ${commandText({ cmd: "study.set", analysis: { type: "static", plasticity: true } })} (the material needs a true stress-strain curve with its source) and run again.`,
)

/** Safety factor from a stress value (not interpolated: yield / σ is not linear in σ). */
export const safetyFactorAt = (results: RunResults, vonMises: number): number | null => {
  const strength = staticResultsOf(results.analysis.summary)?.limits.yield ?? null
  return strength === null ? null : safetyFactorOf(strength, vonMises)
}
