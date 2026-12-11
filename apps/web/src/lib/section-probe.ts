import type { Vec3 } from "@loadpath/contracts"
import { type Blend, type ClipPlane, SINGULAR_LINE, sideOf } from "@loadpath/viewport"
import type { VolumeScene } from "../state/scene-loader"
import { type Plot, type PlotField, principalComponent } from "./plot"
import { type Callout, reading } from "./probe"

/*
 * Probes on a section's cut face. A cut-face point lies inside the part, between volume nodes,
 * so it is anchored there (not on the skin, as a click on the part is): the cap triangle's three
 * vertices, each a blend of two volume nodes, give up to six nodes and weights. Like a skin
 * probe it holds no value: it reads the plot drawn now, from the volume the cap is coloured from.
 */

/** A place on the cut face: volume nodes and weights that sum to 1. */
export interface SectionProbe {
  readonly id: number
  /** The volume it was placed in (its positions key); a new run drops it. */
  readonly volumeKey: string
  readonly nodes: readonly number[]
  readonly weights: readonly number[]
}

/** The volume field a plot colours the cut face with: the same field as the skin's. */
export const volumeValues = (plot: Plot, v: VolumeScene): Float32Array | null => {
  const of: { readonly [P in Plot]: Float32Array | null } = {
    vonMises: v.vonMises,
    vonMisesElement: v.vonMisesElement,
    displacement: v.displacementMagnitude,
    safetyFactor: v.safetyFactor,
    belowTarget: v.safetyFactor,
    error: v.error,
    principalMax: v.principal === null ? null : principalComponent(v.principal, 0),
    principalMin: v.principal === null ? null : principalComponent(v.principal, 2),
    meshQuality: null,
    plasticStrain: v.plasticStrain,
    // Damage is drawn on the surface only, where fatigue cracks start.
    damage: null,
    // The volume carries a stress solve's fields; a heat solve's are drawn on the skin only.
    temperature: null,
    heatFlux: null,
  }
  return of[plot]
}

/**
 * The volume nodes under a point of a cap triangle: `corners` are its cap vertices and
 * `weights` the point's barycentric weights on them.
 */
export function sectionAnchor(
  blend: Blend,
  corners: readonly [number, number, number],
  weights: readonly [number, number, number],
): Pick<SectionProbe, "nodes" | "weights"> {
  const at = new Map<number, number>()
  const add = (node: number, w: number) => at.set(node, (at.get(node) ?? 0) + w)
  for (let k = 0; k < 3; k++) {
    const c = corners[k] ?? 0
    const t = blend.w[c] ?? 0
    add(blend.a[c] ?? 0, (weights[k] ?? 0) * (1 - t))
    add(blend.b[c] ?? 0, (weights[k] ?? 0) * t)
  }
  const kept = [...at].filter(([, w]) => w > 0)
  return { nodes: kept.map(([n]) => n), weights: kept.map(([, w]) => w) }
}

/** How far off the plane a cut-face point may lie and still be on it (float32 positions). */
const ON_PLANE_MM = 1e-3

const sum3 = (p: SectionProbe, field: ArrayLike<number>): Vec3 => {
  const out = [0, 0, 0]
  p.nodes.forEach((n, i) => {
    for (let k = 0; k < 3; k++)
      out[k] = (out[k] ?? 0) + (p.weights[i] ?? 0) * (field[n * 3 + k] ?? 0)
  })
  return [out[0] ?? 0, out[1] ?? 0, out[2] ?? 0]
}

/**
 * Callouts for the probes on this volume's cut face, numbered after the `before` skin probes.
 * A probe the plane has since moved off is not shown: it marks a point of a cut no longer drawn.
 */
export function sectionCallouts(
  probes: readonly SectionProbe[],
  field: PlotField,
  volume: VolumeScene,
  plane: ClipPlane,
  before: number,
): Callout[] {
  const values = volumeValues(field.plot, volume)
  if (values === null) return []
  return probes
    .filter((p) => p.volumeKey === volume.key)
    .flatMap((p, i): Callout[] => {
      const at = sum3(p, volume.positions)
      if (Math.abs(sideOf(plane, at[0], at[1], at[2])) > ON_PLANE_MM) return []
      const value = p.nodes.reduce((s, n, k) => s + (p.weights[k] ?? 0) * (values[n] ?? 0), 0)
      // Trusted as a skin probe is: by its nearest node.
      const nearest = p.nodes[p.weights.indexOf(Math.max(...p.weights))] ?? 0
      const singular = volume.trusted[nearest] === 0
      return [
        {
          key: `section-probe${p.id}`,
          label: `Probe ${before + i + 1}`,
          at,
          shift: sum3(p, volume.displacement),
          text: singular ? SINGULAR_LINE.toLowerCase() : reading(value, field.unit, field),
          tone: singular ? "singular" : "normal",
        },
      ]
    })
}
