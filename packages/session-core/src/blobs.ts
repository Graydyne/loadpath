import { Context, Layer } from "effect"

/**
 * Binary payloads (tessellation, result fields) served over `GET /blob/:id`. Blobs are immutable:
 * a new import or run publishes a new group and drops the previous one, so an id seen in a
 * snapshot either returns exactly the bytes it named or 404s.
 */

export type BlobDType = "float32" | "uint32" | "uint8"

export interface BlobMeta {
  readonly id: string
  readonly contentType: string
  readonly dtype: BlobDType
  /** Number of elements (not bytes). */
  readonly length: number
  /** Elements per item: 3 for xyz positions, 1 for a scalar field. */
  readonly itemSize: number
  readonly bytes: number
}

export interface Blob {
  readonly meta: BlobMeta
  readonly data: Uint8Array
}

/** Blobs are published and dropped per group, e.g. "results" or "geometry-<sha>". */
export type BlobGroup = string

export type TypedArray = Float32Array | Uint32Array | Uint8Array

const dtypeOf = (array: TypedArray): BlobDType =>
  array instanceof Float32Array ? "float32" : array instanceof Uint32Array ? "uint32" : "uint8"

export interface BlobStore {
  /** Replace every blob of `group` with these arrays; returns their ids by key. */
  readonly publish: <K extends string>(
    group: BlobGroup,
    arrays: Readonly<Record<K, { readonly array: TypedArray; readonly itemSize: number }>>,
  ) => Readonly<Record<K, string>>
  readonly clear: (group: BlobGroup) => void
  readonly get: (id: string) => Blob | undefined
}

export const createBlobStore = (): BlobStore => {
  // Each store's ids start with its own random tag, so ids stay unique across the sessions of a
  // workspace: one HTTP route serves every tab's blobs, and clients cache them by id.
  const store = globalThis.crypto.randomUUID().slice(0, 8)
  const blobs = new Map<string, Blob>()
  const groups = new Map<BlobGroup, string[]>()
  let counter = 0

  const clear = (group: BlobGroup) => {
    for (const id of groups.get(group) ?? []) blobs.delete(id)
    groups.delete(group)
  }

  return {
    publish: <K extends string>(
      group: BlobGroup,
      arrays: Readonly<Record<K, { readonly array: TypedArray; readonly itemSize: number }>>,
    ) => {
      clear(group)
      counter += 1
      const ids: string[] = []
      const out = {} as Record<K, string>
      for (const key of Object.keys(arrays) as K[]) {
        const { array, itemSize } = arrays[key]
        const id = `${store}-${group}-${counter}-${key}`
        const data = new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
        blobs.set(id, {
          data,
          meta: {
            id,
            contentType: "application/octet-stream",
            dtype: dtypeOf(array),
            length: array.length,
            itemSize,
            bytes: array.byteLength,
          },
        })
        ids.push(id)
        out[key] = id
      }
      groups.set(group, ids)
      return out
    },
    clear,
    get: (id) => blobs.get(id),
  }
}

/** The session's binary payloads, one store per session: in memory on every host. */
export class Blobs extends Context.Service<Blobs, BlobStore>()("@loadpath/session-core/Blobs") {
  static readonly layer: Layer.Layer<Blobs> = Layer.sync(Blobs, createBlobStore)
}
