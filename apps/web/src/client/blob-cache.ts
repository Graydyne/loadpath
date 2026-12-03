import type { BlobArrays, BlobDType } from "../protocol/blobs"

/** Fetch one blob's bytes as `dtype`; must honour `signal`. */
export type BlobFetcher = <D extends BlobDType>(
  id: string,
  dtype: D,
  signal: AbortSignal,
) => Promise<BlobArrays[D]>

interface Entry {
  readonly dtype: BlobDType
  readonly promise: Promise<BlobArrays[BlobDType]>
  readonly controller: AbortController
  waiters: number
  settled: boolean
}

export const abortError = () => new DOMException("The blob fetch was cancelled.", "AbortError")

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === "AbortError"

/**
 * Blobs are immutable, so a fetched id is kept forever (until `retain` drops it) and concurrent
 * requests for one id share a single download. Each caller may cancel with its own signal; the
 * download itself is cancelled only when every caller waiting for it has given up, so one stale
 * view cannot break another's fetch.
 */
export function createBlobCache(fetcher: BlobFetcher) {
  const entries = new Map<string, Entry>()

  const start = (id: string, dtype: BlobDType): Entry => {
    const controller = new AbortController()
    const entry: Entry = {
      dtype,
      controller,
      waiters: 0,
      settled: false,
      promise: fetcher(id, dtype, controller.signal).then(
        (v) => {
          entry.settled = true
          return v
        },
        (e: unknown) => {
          entry.settled = true
          // Failed or cancelled downloads are forgotten so the next request tries again.
          if (entries.get(id) === entry) entries.delete(id)
          throw e
        },
      ),
    }
    entries.set(id, entry)
    return entry
  }

  function get<D extends BlobDType>(
    id: string,
    dtype: D,
    signal?: AbortSignal,
  ): Promise<BlobArrays[D]> {
    if (signal?.aborted) return Promise.reject(abortError())
    const existing = entries.get(id)
    const entry = existing !== undefined && existing.dtype === dtype ? existing : start(id, dtype)
    // The entry was started for this dtype, so its value is BlobArrays[D].
    const typed = entry.promise as Promise<BlobArrays[D]>
    if (signal === undefined || entry.settled) return typed
    entry.waiters += 1
    return new Promise<BlobArrays[D]>((resolve, reject) => {
      const onAbort = () => {
        entry.waiters -= 1
        if (entry.waiters === 0 && !entry.settled) {
          entry.controller.abort()
          if (entries.get(id) === entry) entries.delete(id)
        }
        reject(abortError())
      }
      signal.addEventListener("abort", onAbort, { once: true })
      typed.then(
        (v) => {
          signal.removeEventListener("abort", onAbort)
          entry.waiters -= 1
          resolve(v)
        },
        (e: unknown) => {
          signal.removeEventListener("abort", onAbort)
          entry.waiters -= 1
          reject(e)
        },
      )
    })
  }

  return {
    get,
    /** Forget every blob not in `ids` (a new import or run replaced them on the server). */
    retain(ids: Iterable<string>) {
      const keep = new Set(ids)
      for (const id of entries.keys()) if (!keep.has(id)) entries.delete(id)
    },
    has: (id: string) => entries.get(id)?.settled === true,
    get size() {
      return entries.size
    },
  }
}

export type BlobCache = ReturnType<typeof createBlobCache>
