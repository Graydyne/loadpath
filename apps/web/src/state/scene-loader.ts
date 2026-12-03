import type { SessionClient } from "../client/session-client"
import { BlobFormatError } from "../protocol/blobs"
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
  /** 1 where the stress is trusted, 0 inside an excluded singular region. */
  readonly trusted: Uint8Array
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

export async function loadResultScene(
  client: SessionClient,
  skin: ResultSkinRef,
  fields: ResultFields,
  signal: AbortSignal,
): Promise<ResultScene> {
  const f32 = (id: string) => client.fetchBlob(id, "float32", signal)
  const [positions, indices, faceTags, vonMises, displacement, magnitude, principal, sf, trusted] =
    await Promise.all([
      f32(skin.positions),
      client.fetchBlob(skin.indices, "uint32", signal),
      client.fetchBlob(skin.faceIds, "uint32", signal),
      f32(fields.vonMises.blob),
      f32(fields.displacement.blob),
      f32(fields.displacementMagnitude.blob),
      f32(fields.principal.blob),
      fields.safetyFactor === null ? Promise.resolve(null) : f32(fields.safetyFactor.blob),
      client.fetchBlob(fields.trusted.blob, "uint8", signal),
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
  return {
    key: skin.positions,
    surface: surfaceFromPacked({ positions, indices, faceTags }),
    vonMises,
    displacement,
    displacementMagnitude: magnitude,
    principal,
    safetyFactor: sf,
    trusted,
  }
}
