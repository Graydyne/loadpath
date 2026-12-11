import type { PlacedClip, VolumeRef } from "@loadpath/contracts"
import type { TypedArray } from "@loadpath/session-core"
import { blendField, blendFlags, clipPlane, sectionCap, type VolumeMesh } from "@loadpath/viewport"
import type { RenderSection } from "@loadpath/viewport/headless"
import type { Solution } from "./pipeline/run.ts"

/*
 * The solved volume as section views read it: every node and element, with nodal fields, in the
 * float32 the app receives. The headless renderer cuts this same copy, so a section rendered here
 * and one drawn in the app start from identical numbers.
 */

export interface VolumeFields {
  readonly mesh: VolumeMesh & { readonly positions: Float32Array }
  readonly vonMises: Float32Array
  /** Each node's largest element von Mises, not averaged (the element stress plot). */
  readonly vonMisesElement: Float32Array
  /** The error indicator per node, a ratio. */
  readonly error: Float32Array
  readonly displacement: Float32Array
  readonly displacementMagnitude: Float32Array
  readonly safetyFactor: Float32Array | null
  /** P1, P2, P3 per node (MPa), for sections of a principal stress plot. */
  readonly principal: Float32Array
  readonly trusted: Uint8Array
  /** Equivalent plastic strain per node, %; null on a run without plasticity. */
  readonly plasticStrain: Float32Array | null
}

export const volumeOf = (solution: Solution): VolumeFields => {
  const { mesh, result } = solution.solved
  return {
    mesh: { positions: Float32Array.from(mesh.nodes), elements: mesh.elements },
    vonMises: Float32Array.from(result.vonMises),
    vonMisesElement: Float32Array.from(solution.vonMisesElement),
    error: Float32Array.from(solution.error),
    displacement: Float32Array.from(result.displacement),
    displacementMagnitude: Float32Array.from(solution.displacementMagnitude),
    safetyFactor: solution.safetyFactor === null ? null : Float32Array.from(solution.safetyFactor),
    principal: Float32Array.from(result.principal),
    trusted: solution.trusted,
    plasticStrain:
      solution.plasticStrain === null
        ? null
        : Float32Array.from(solution.plasticStrain, (v) => v * 100),
  }
}

/** The volume's arrays for the results blob group, keyed apart from the skin's. */
export const volumeArrays = (
  v: VolumeFields,
): Record<string, { array: TypedArray; itemSize: number }> => ({
  "volume.positions": { array: v.mesh.positions, itemSize: 3 },
  "volume.elements": { array: v.mesh.elements, itemSize: 10 },
  "volume.vonMises": { array: v.vonMises, itemSize: 1 },
  "volume.vonMisesElement": { array: v.vonMisesElement, itemSize: 1 },
  "volume.error": { array: v.error, itemSize: 1 },
  "volume.displacement": { array: v.displacement, itemSize: 3 },
  "volume.displacementMagnitude": { array: v.displacementMagnitude, itemSize: 1 },
  ...(v.safetyFactor === null
    ? {}
    : { "volume.safetyFactor": { array: v.safetyFactor, itemSize: 1 } }),
  "volume.principal": { array: v.principal, itemSize: 3 },
  "volume.trusted": { array: v.trusted, itemSize: 1 },
  ...(v.plasticStrain === null
    ? {}
    : { "volume.plasticStrain": { array: v.plasticStrain, itemSize: 1 } }),
})

/** The snapshot's reference to the published volume. */
export const volumeRef = (v: VolumeFields, id: (key: string) => string): VolumeRef => ({
  positions: id("volume.positions"),
  elements: id("volume.elements"),
  nodes: v.mesh.positions.length / 3,
  elementCount: v.mesh.elements.length / 10,
  vonMises: id("volume.vonMises"),
  vonMisesElement: id("volume.vonMisesElement"),
  error: id("volume.error"),
  displacement: id("volume.displacement"),
  displacementMagnitude: id("volume.displacementMagnitude"),
  safetyFactor: v.safetyFactor === null ? null : id("volume.safetyFactor"),
  principal: id("volume.principal"),
  trusted: id("volume.trusted"),
  ...(v.plasticStrain === null ? {} : { plasticStrain: id("volume.plasticStrain") }),
})

/** What a section is drawn with: the plotted field ("mesh" has none), trusted or not. */
export type SectionField =
  | { readonly kind: "none" }
  | { readonly kind: "plain"; readonly values: Float32Array }
  | { readonly kind: "stress"; readonly values: Float32Array }

/** The section a render draws: the plane on the skin, the cap cut from the volume, its values. */
export const renderSection = (
  clip: PlacedClip,
  skinPositions: Float32Array,
  volume: VolumeFields,
  field: SectionField,
  deformed: boolean,
): RenderSection => {
  const plane = clipPlane(clip, skinPositions)
  const cap = sectionCap(volume.mesh, plane)
  return {
    plane,
    cap,
    values: field.kind === "none" ? null : blendField(cap.blend, field.values),
    trusted: field.kind === "stress" ? blendFlags(cap.blend, volume.trusted) : null,
    displacement: deformed ? blendField(cap.blend, volume.displacement, 3) : null,
  }
}
