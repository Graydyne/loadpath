import { describe, expect, it, vi } from "vitest"
import { abortError, createBlobCache, isAbort } from "../src/client/blob-cache"
import { blobOf, decodeBlob } from "../src/protocol/blobs"
import type { BlobArrays, BlobDType } from "../src/protocol/blobs"

/** A fetcher whose downloads the test resolves by hand; it honours abort like fetch does. */
function manualFetcher() {
  const calls: { id: string; signal: AbortSignal; resolve: (v: Float32Array) => void }[] = []
  const fetcher = <D extends BlobDType>(id: string, _dtype: D, signal: AbortSignal) =>
    new Promise<BlobArrays[D]>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(abortError()))
      calls.push({ id, signal, resolve: (v) => resolve(v as BlobArrays[D]) })
    })
  return { calls, fetcher }
}

describe("blob cache", () => {
  it("downloads an id once and serves the cached array after", async () => {
    const { calls, fetcher } = manualFetcher()
    const cache = createBlobCache(fetcher)
    const a = cache.get("b1", "float32")
    const b = cache.get("b1", "float32")
    expect(calls).toHaveLength(1)
    calls[0]?.resolve(Float32Array.of(1, 2))
    expect(await a).toBe(await b)
    await cache.get("b1", "float32")
    expect(calls).toHaveLength(1)
  })

  it("cancels the download only when every waiter has gone", async () => {
    const { calls, fetcher } = manualFetcher()
    const cache = createBlobCache(fetcher)
    const one = new AbortController()
    const two = new AbortController()
    const p1 = cache.get("b1", "float32", one.signal)
    const p2 = cache.get("b1", "float32", two.signal)
    one.abort()
    await expect(p1).rejects.toSatisfy(isAbort)
    expect(calls[0]?.signal.aborted).toBe(false)
    two.abort()
    await expect(p2).rejects.toSatisfy(isAbort)
    expect(calls[0]?.signal.aborted).toBe(true)
    // A cancelled download is forgotten, so asking again starts a new one.
    void cache.get("b1", "float32")
    expect(calls).toHaveLength(2)
  })

  it("forgets failed downloads so the next request retries", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("HTTP 500"))
      .mockResolvedValueOnce(Float32Array.of(3))
    const cache = createBlobCache(fetcher)
    await expect(cache.get("b1", "float32")).rejects.toThrow("HTTP 500")
    expect(await cache.get("b1", "float32")).toEqual(Float32Array.of(3))
  })

  it("drops blobs a new snapshot no longer names", async () => {
    const cache = createBlobCache(<D extends BlobDType>() =>
      Promise.resolve(Float32Array.of(1) as BlobArrays[D]),
    )
    await cache.get("old", "float32")
    await cache.get("new", "float32")
    cache.retain(["new"])
    expect(cache.has("old")).toBe(false)
    expect(cache.has("new")).toBe(true)
  })
})

describe("decodeBlob", () => {
  it("turns bytes into the typed array the meta names", () => {
    const { meta, bytes } = blobOf("b", Uint32Array.of(7, 8, 9), 3)
    expect(decodeBlob(meta, bytes, "uint32")).toEqual(Uint32Array.of(7, 8, 9))
  })

  it("refuses a blob whose dtype or length does not match", () => {
    const { meta, bytes } = blobOf("b", Float32Array.of(1, 2), 1)
    expect(() => decodeBlob(meta, bytes, "uint8")).toThrow(/holds float32, expected uint8/)
    expect(() => decodeBlob({ ...meta, length: 3 }, bytes, "float32")).toThrow(/bytes/)
  })
})
