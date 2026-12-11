import type { SessionClient } from "../client/session-client"
import { BlobFormatError } from "../protocol/blobs"
import type { MeshPreviewSnapshot, VolumeRef } from "@loadpath/contracts"
import type { ResultFields, ResultSkinRef, TessellationRef } from "../protocol/snapshot"
import {
  faceOutlines,
  surfaceFromPacked,
  type DrawnSurface,
} from "../components/viewport/scene-data"

/*
 * Turns the snapshot's blob references into what the viewport draws. Every array's length is
 * checked against the counts the snapshot states, so a short or mismatched blob fails here with
 * a clear message instead of drawing garbage.
 */

export interface GeometryScene {
  /** The tessellation's positions blob id: a new id means a new part. */
  readonly key: string
  readonly surface: DrawnSurface
  readonly outlines: readonly Float32Array[]
}

/** The solved skin and its per-vertex fields, aligned with `surface.positions`. */
export interface ResultScene {
  readonly key: string
  readonly surface: DrawnSurface
  readonly vonMises: Float32Array
  readonly displacement: Float32Array
  readonly displacementMagnitude: Float32Array
  readonly principal: Float32Array
  readonly safetyFactor: Float32Array | null
  /** Element (unaveraged) von Mises: the largest of the elements' own stresses at the vertex. */
  readonly vonMisesElement: Float32Array
  /** The error indicator: the local energy-norm error over the part's mean, a ratio. */
  readonly error: Float32Array
  /** 1 where the stress is trusted, 0 inside an excluded singular region. */
  readonly trusted: Uint8Array
  /** Equivalent plastic strain, %; null on a run without plasticity. */
  readonly plasticStrain: Float32Array | null
}

/** The mesh mesh.generate made, before any run: its skin and each vertex's element quality. */
export interface MeshScene {
  readonly key: string
  readonly surface: DrawnSurface
  readonly quality: Float32Array
}

function expectLength(what: string, array: { readonly length: number }, n: number) {
  if (array.length !== n)
    throw new BlobFormatError(`The ${what} has ${array.length} values; expected ${n}.`)
}

export async function loadGeometryScene(
  client: SessionClient,
  ref: TessellationRef,
  signal: AbortSignal,
): Promise<GeometryScene> {
  const [positions, normals, indices, faceTags] = await Promise.all([
    client.fetchBlob(ref.positions, "float32", signal),
    client.fetchBlob(ref.normals, "float32", signal),
    client.fetchBlob(ref.indices, "uint32", signal),
    client.fetchBlob(ref.faceIds, "uint32", signal),
  ])
  expectLength("part's positions", positions, ref.vertices * 3)
  expectLength("part's normals", normals, ref.vertices * 3)
  expectLength("part's triangles", indices, ref.triangles * 3)
  expectLength("part's face tags", faceTags, ref.triangles)
  const surface = surfaceFromPacked({ positions, normals, indices, faceTags })
  return { key: ref.positions, surface, outlines: faceOutlines(surface) }
}

export async function loadMeshScene(
  client: SessionClient,
  ref: MeshPreviewSnapshot,
  signal: AbortSignal,
): Promise<MeshScene> {
  const [positions, indices, faceTags, quality] = await Promise.all([
    client.fetchBlob(ref.skin.positions, "float32", signal),
    client.fetchBlob(ref.skin.indices, "uint32", signal),
    client.fetchBlob(ref.skin.faceIds, "uint32", signal),
    client.fetchBlob(ref.quality.blob, "float32", signal),
  ])
  expectLength("mesh's positions", positions, ref.skin.vertices * 3)
  expectLength("mesh's triangles", indices, ref.skin.triangles * 3)
  expectLength("mesh's face tags", faceTags, ref.skin.triangles)
  expectLength("mesh quality field", quality, ref.skin.vertices)
  return {
    key: ref.skin.positions,
    surface: surfaceFromPacked({ positions, indices, faceTags }),
    quality,
  }
}

export async function loadResultScene(
  client: SessionClient,
  skin: ResultSkinRef,
  fields: ResultFields,
  signal: AbortSignal,
): Promise<ResultScene> {
  const f32 = (id: string) => client.fetchBlob(id, "float32", signal)
  const [
    positions,
    indices,
    faceTags,
    vonMises,
    displacement,
    magnitude,
    principal,
    sf,
    trusted,
    vonMisesElement,
    error,
    plasticStrain,
  ] = await Promise.all([
    f32(skin.positions),
    client.fetchBlob(skin.indices, "uint32", signal),
    client.fetchBlob(skin.faceIds, "uint32", signal),
    f32(fields.vonMises.blob),
    f32(fields.displacement.blob),
    f32(fields.displacementMagnitude.blob),
    f32(fields.principal.blob),
    fields.safetyFactor === null ? Promise.resolve(null) : f32(fields.safetyFactor.blob),
    client.fetchBlob(fields.trusted.blob, "uint8", signal),
    f32(fields.vonMisesElement.blob),
    f32(fields.error.blob),
    fields.plasticStrain === undefined ? Promise.resolve(null) : f32(fields.plasticStrain.blob),
  ])
  const n = skin.vertices
  expectLength("result skin's positions", positions, n * 3)
  expectLength("result skin's triangles", indices, skin.triangles * 3)
  expectLength("result skin's face tags", faceTags, skin.triangles)
  expectLength("von Mises field", vonMises, n)
  expectLength("displacement field", displacement, n * 3)
  expectLength("displacement magnitude", magnitude, n)
  expectLength("principal stress field", principal, n * 3)
  if (sf !== null) expectLength("safety factor field", sf, n)
  expectLength("trusted mask", trusted, n)
  expectLength("element von Mises field", vonMisesElement, n)
  expectLength("error field", error, n)
  if (plasticStrain !== null) expectLength("plastic strain field", plasticStrain, n)
  return {
    key: skin.positions,
    surface: surfaceFromPacked({ positions, indices, faceTags }),
    vonMises,
    displacement,
    displacementMagnitude: magnitude,
    principal,
    safetyFactor: sf,
    vonMisesElement,
    error,
    trusted,
    plasticStrain,
  }
}

/** The solved volume a section cap is cut from: every node, the C3D10 elements, nodal fields. */
export interface VolumeScene {
  /** The volume's positions blob id: a new id means a new run. */
  readonly key: string
  readonly positions: Float32Array
  readonly elements: Uint32Array
  readonly vonMises: Float32Array
  readonly vonMisesElement: Float32Array
  readonly error: Float32Array
  readonly displacement: Float32Array
  readonly displacementMagnitude: Float32Array
  readonly safetyFactor: Float32Array | null
  /** P1, P2, P3 per node; null for a run saved before it was published. */
  readonly principal: Float32Array | null
  readonly trusted: Uint8Array
  /** Equivalent plastic strain per node, %; null on a run without plasticity. */
  readonly plasticStrain: Float32Array | null
}

export async function loadVolumeScene(
  client: SessionClient,
  ref: VolumeRef,
  signal: AbortSignal,
): Promise<VolumeScene> {
  const f32 = (id: string) => client.fetchBlob(id, "float32", signal)
  const [
    positions,
    elements,
    vonMises,
    vonMisesElement,
    error,
    displacement,
    magnitude,
    sf,
    principal,
    trusted,
    plasticStrain,
  ] = await Promise.all([
    f32(ref.positions),
    client.fetchBlob(ref.elements, "uint32", signal),
    f32(ref.vonMises),
    f32(ref.vonMisesElement),
    f32(ref.error),
    f32(ref.displacement),
    f32(ref.displacementMagnitude),
    ref.safetyFactor === null ? Promise.resolve(null) : f32(ref.safetyFactor),
    ref.principal === null ? Promise.resolve(null) : f32(ref.principal),
    client.fetchBlob(ref.trusted, "uint8", signal),
    ref.plasticStrain === undefined ? Promise.resolve(null) : f32(ref.plasticStrain),
  ])
  const n = ref.nodes
  expectLength("volume's positions", positions, n * 3)
  expectLength("volume's elements", elements, ref.elementCount * 10)
  expectLength("volume's von Mises field", vonMises, n)
  expectLength("volume's element von Mises field", vonMisesElement, n)
  expectLength("volume's error field", error, n)
  expectLength("volume's displacement field", displacement, n * 3)
  expectLength("volume's displacement magnitude", magnitude, n)
  if (sf !== null) expectLength("volume's safety factor field", sf, n)
  if (principal !== null) expectLength("volume's principal stresses", principal, n * 3)
  expectLength("volume's trusted mask", trusted, n)
  if (plasticStrain !== null) expectLength("volume's plastic strain field", plasticStrain, n)
  return {
    key: ref.positions,
    positions,
    elements,
    vonMises,
    vonMisesElement,
    error,
    displacement,
    displacementMagnitude: magnitude,
    safetyFactor: sf,
    principal,
    trusted,
    plasticStrain,
  }
}
