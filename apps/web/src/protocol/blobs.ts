import type { BlobDType } from "@loadpath/session-core"
import { Schema } from "effect"

/*
 * Binary payloads at GET /blob/:id (raw little-endian elements) with their description at
 * GET /blob/:id/meta. Blobs are immutable: an id names exactly one byte sequence forever.
 */

export const BLOB_DTYPES = ["float32", "uint32", "uint8"] as const satisfies readonly BlobDType[]
export type { BlobDType }

export const BlobMetaSchema = Schema.Struct({
  id: Schema.String,
  contentType: Schema.String,
  dtype: Schema.Literals(BLOB_DTYPES),
  length: Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  itemSize: Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  bytes: Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
})
export type BlobMeta = typeof BlobMetaSchema.Type

/** The typed array each dtype decodes to. */
export interface BlobArrays {
  readonly float32: Float32Array
  readonly uint32: Uint32Array
  readonly uint8: Uint8Array
}
export type BlobArray = BlobArrays[BlobDType]

const BYTES_PER: Record<BlobDType, number> = { float32: 4, uint32: 4, uint8: 1 }

export class BlobFormatError extends Error {
  override readonly name = "BlobFormatError"
}

/**
 * Turn raw bytes into the typed array `expected` names, checking them against the meta. Throws
 * BlobFormatError when the server sent something else, so a mislabelled blob never reaches a
 * shader as garbage.
 */
export function decodeBlob<D extends BlobDType>(
  meta: BlobMeta,
  bytes: ArrayBuffer,
  expected: D,
): BlobArrays[D] {
  if (meta.dtype !== expected) {
    throw new BlobFormatError(`Blob ${meta.id} holds ${meta.dtype}, expected ${expected}.`)
  }
  const size = BYTES_PER[expected]
  if (bytes.byteLength !== meta.length * size || bytes.byteLength !== meta.bytes) {
    throw new BlobFormatError(
      `Blob ${meta.id} is ${bytes.byteLength} bytes; its meta says ${meta.length} × ${size}.`,
    )
  }
  const arrays: { readonly [K in BlobDType]: (b: ArrayBuffer) => BlobArrays[K] } = {
    float32: (b) => new Float32Array(b),
    uint32: (b) => new Uint32Array(b),
    uint8: (b) => new Uint8Array(b),
  }
  return arrays[expected](bytes)
}

/** Wrap an in-memory typed array as a blob (the mock session serves these). */
export function blobOf(
  id: string,
  array: BlobArray,
  itemSize: number,
): {
  readonly meta: BlobMeta
  readonly bytes: ArrayBuffer
} {
  const dtype: BlobDType =
    array instanceof Float32Array ? "float32" : array instanceof Uint32Array ? "uint32" : "uint8"
  const bytes = array.slice().buffer
  return {
    meta: {
      id,
      contentType: "application/octet-stream",
      dtype,
      length: array.length,
      itemSize,
      bytes: bytes.byteLength,
    },
    bytes,
  }
}
