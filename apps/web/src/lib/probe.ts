import { SINGULAR_LINE, singularLabel } from "@loadpath/viewport"
import { formatRefinement, singularName, type Vec3 } from "@loadpath/contracts"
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

/** The probe's nearest mesh node: the corner with the largest weight. The spot is what it is. */
function nearestCorner(p: Pick<ProbeAnchor, "nodes" | "weights">): number {
  const [w0, w1, w2] = p.weights
  const k = w0 >= w1 && w0 >= w2 ? 0 : w1 >= w2 ? 1 : 2
  return p.nodes[k]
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
    singular: !field.trustedAt(nearestCorner(p)),
  }
}

/** The skin vertex nearest a point: where a Max/Min callout rides on the deformed shape. */
function nearestVertex(positions: Float32Array, at: Vec3): number {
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
  /** "Max", "Min", "Probe 1", "Sharp corner". */
  readonly label: string
  /** "50.98 MPa", "left out". */
  readonly text: string
  /**
   * singular: a singular spot, or a probe inside one, whose value is not real. note: a review
   * note's pin, a square dot, so it never reads as a result value.
   */
  readonly tone: "normal" | "singular" | "note"
}

interface ResultMesh {
  readonly key: string
  readonly positions: Float32Array
  /** Null for a heat run alone: nothing moves. */
  readonly displacement: Float32Array | null
}

/** The displacement at the skin vertex nearest a point. */
export function vertexShift(
  positions: Float32Array,
  displacement: Float32Array | null,
  at: Vec3,
): Vec3 {
  if (displacement === null) return [0, 0, 0]
  const n = nearestVertex(positions, at)
  return [displacement[n * 3] ?? 0, displacement[n * 3 + 1] ?? 0, displacement[n * 3 + 2] ?? 0]
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
/**
 * A probe's number: 4 significant digits, except a value under a thousandth of the legend's span,
 * which is solver noise at this scale and reads as the legend would print it ("0.0", not
 * "0.00006067").
 */
export function reading(value: number, unit: string, field: PlotField): string {
  const { min, max } = field.model.range
  const noise = Math.abs(value) < Math.abs(max - min) * 1e-3
  const text = noise ? field.model.format(value) : field.model.formatValue(value)
  return unit ? `${text} ${unit}` : text
}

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
      mesh.displacement?.[m.vertex * 3] ?? 0,
      mesh.displacement?.[m.vertex * 3 + 1] ?? 0,
      mesh.displacement?.[m.vertex * 3 + 2] ?? 0,
    ],
    text: m.text,
    tone: "normal",
  }))
  const shown = probes.filter((p) => p.resultKey === mesh.key)
  // A probe on an extreme's spot (its nearest corner is the extreme's vertex) shares that label:
  // "Min: 4.89, probe 1", not two labels side by side. A singular spot keeps its own words.
  const onMarker = (p: ProbeAnchor) => {
    const corner = nearestCorner(p)
    return field.trustedAt(corner) ? field.model.callouts.findIndex((m) => m.vertex === corner) : -1
  }
  const merged = markers.map((m, k) => {
    const numbers = shown.flatMap((p, i) => (onMarker(p) === k ? [`probe ${i + 1}`] : []))
    return numbers.length === 0 ? m : { ...m, text: [m.text, ...numbers].join(", ") }
  })
  const placed = shown.flatMap((p, i): Callout[] => {
    if (onMarker(p) >= 0) return []
    const rest = probeCallout(p, field, mesh.positions, mesh.displacement, 0)
    const moved = probeCallout(p, field, mesh.positions, mesh.displacement, 1)
    return [
      {
        key: `probe${p.id}`,
        label: `Probe ${i + 1}`,
        at: rest.at,
        shift: sub(moved.at, rest.at),
        // A singular value is not real: no number, the reason (DESIGN.md "never a red number").
        text: rest.singular ? SINGULAR_LINE.toLowerCase() : reading(rest.value, rest.unit, field),
        tone: rest.singular ? "singular" : "normal",
      },
    ]
  })
  return [...merged, ...placed]
}

/**
 * Excluded singular spots as callouts with the hatched dot, from their records: "The edge of the
 * fixed support, left out: 62.62 → 90.33 MPa when refined", the same name and numbers as the
 * legend and the verdict (the PNG prints the same).
 */
export function singularCallouts(
  spots: readonly {
    readonly at: Vec3
    readonly name?: string
    readonly region: string
    readonly stress: { readonly first: number; readonly refined: number } | null
  }[],
  mesh: ResultMesh,
): Callout[] {
  return spots.map((s, i) => ({
    key: `singular${i}`,
    label: singularLabel(singularName(s)),
    at: s.at,
    shift: vertexShift(mesh.positions, mesh.displacement, s.at),
    text: s.stress === null ? "" : formatRefinement(s.stress),
    tone: "singular",
  }))
}

/** The one line a callout shows: "Probe 2: 0 MPa", "Sharp corner, excluded". */
export const calloutLine = (c: Pick<Callout, "label" | "text">): string =>
  c.text === "" ? c.label : `${c.label}: ${c.text}`
