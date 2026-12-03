import type { Vec3 } from "@loadpath/contracts"
import { formatGrowth, formatNumber } from "@loadpath/contracts"
import type { PlotField } from "./plot"

type Three<T> = readonly [T, T, T]

/**
 * A probe is a place on the result mesh: three skin vertices and barycentric weights. It holds
 * no value, so it can never show a number from another plot or another run.
 */
export interface ProbeAnchor {
  readonly id: number
  /** The run it was placed on (the skin positions key); probes from another run are dropped. */
  readonly resultKey: string
  readonly nodes: Three<number>
  readonly weights: Three<number>
}

/** What a probe shows right now: the active plot's value at its place on the deformed shape. */
export interface ProbeCallout {
  readonly at: Vec3
  readonly value: number
  readonly unit: string
  readonly singular: boolean
}

export function probeCallout(
  p: ProbeAnchor,
  field: PlotField,
  positions: Float32Array,
  displacement: Float32Array | null,
  deform: number,
): ProbeCallout {
  const at: [number, number, number] = [0, 0, 0]
  let value = 0
  for (let k = 0; k < 3; k++) {
    const n = p.nodes[k] ?? 0
    const w = p.weights[k] ?? 0
    value += w * field.valueAt(n)
    for (let c = 0; c < 3; c++)
      at[c] =
        (at[c] ?? 0) + w * ((positions[n * 3 + c] ?? 0) + deform * (displacement?.[n * 3 + c] ?? 0))
  }
  return {
    at,
    value,
    unit: field.unit,
    singular: p.nodes.some((n) => !field.trustedAt(n)),
  }
}

/** The skin vertex nearest a point: where a Max/Min callout rides on the deformed shape. */
export function nearestVertex(positions: Float32Array, at: Vec3): number {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i * 3 < positions.length; i++) {
    const dx = (positions[i * 3] ?? 0) - at[0]
    const dy = (positions[i * 3 + 1] ?? 0) - at[1]
    const dz = (positions[i * 3 + 2] ?? 0) - at[2]
    const d = dx * dx + dy * dy + dz * dz
    if (d < bestD) [best, bestD] = [i, d]
  }
  return best
}

/**
 * One label pinned to the part with a leader: Max/Min, a click probe or a singular spot. All
 * three share this shape and one component, so they read as one family.
 */
export interface Callout {
  readonly key: string
  /** On the undeformed part. */
  readonly at: Vec3
  /** Displacement there; the callout sits at `at + shift · deform`, following the animation. */
  readonly shift: Vec3
  /** "Max", "Min", "Probe 1", "Singular 2". */
  readonly label: string
  /** "50.98 MPa", "+18%". */
  readonly text: string
  /** singular: a singular spot, or a probe inside one, whose value is not real. */
  readonly tone: "normal" | "singular"
}

interface ResultMesh {
  readonly key: string
  readonly positions: Float32Array
  readonly displacement: Float32Array
}

/** The displacement at the skin vertex nearest a point. */
export function vertexShift(positions: Float32Array, displacement: Float32Array, at: Vec3): Vec3 {
  const n = nearestVertex(positions, at)
  return [displacement[n * 3] ?? 0, displacement[n * 3 + 1] ?? 0, displacement[n * 3 + 2] ?? 0]
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const reading = (value: number, unit: string) =>
  unit ? `${formatNumber(value)} ${unit}` : formatNumber(value)

/** The active plot's Max/Min callouts and this run's probes, all read from the plot now. */
export function plotCallouts(
  field: PlotField,
  probes: readonly ProbeAnchor[],
  mesh: ResultMesh,
): Callout[] {
  // The plot model's callouts: the extremes the field table names, in the legend's digits,
  // on the skin vertex nearest the summary's location (the PNG draws the same ones).
  const markers = field.model.callouts.map((m): Callout => ({
    key: m.label,
    label: m.label,
    at: m.at,
    shift: [
      mesh.displacement[m.vertex * 3] ?? 0,
      mesh.displacement[m.vertex * 3 + 1] ?? 0,
      mesh.displacement[m.vertex * 3 + 2] ?? 0,
    ],
    text: m.text,
    tone: "normal",
  }))
  const placed = probes
    .filter((p) => p.resultKey === mesh.key)
    .map((p, i): Callout => {
      const rest = probeCallout(p, field, mesh.positions, mesh.displacement, 0)
      const moved = probeCallout(p, field, mesh.positions, mesh.displacement, 1)
      return {
        key: `probe${p.id}`,
        label: `Probe ${i + 1}`,
        at: rest.at,
        shift: sub(moved.at, rest.at),
        text: rest.singular
          ? `${reading(rest.value, rest.unit)}, singular`
          : reading(rest.value, rest.unit),
        tone: rest.singular ? "singular" : "normal",
      }
    })
  return [...markers, ...placed]
}

/** Excluded singular spots as callouts: "Singular 2 +32%", with the hatched dot. */
export function singularCallouts(
  spots: readonly { readonly at: Vec3; readonly growthPct: number }[],
  mesh: ResultMesh,
): Callout[] {
  return spots.map((s, i) => ({
    key: `singular${i}`,
    label: `Singular ${i + 1}`,
    at: s.at,
    shift: vertexShift(mesh.positions, mesh.displacement, s.at),
    text: formatGrowth(s.growthPct),
    tone: "singular",
  }))
}
