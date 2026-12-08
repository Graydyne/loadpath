import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { makeMemoryPool, meshMemory } from "../src/index.ts"

/*
 * Every mesh this process makes reserves its estimated memory from one pool, so meshes started in
 * several study tabs at once wait for each other instead of together passing what the machine has.
 */

/** `sizes` meshes at once, each holding its bytes of `pool` for a few ms. */
const crowd = (pool: ReturnType<typeof makeMemoryPool>, sizes: readonly number[]) =>
  Effect.runPromise(
    Effect.all(
      sizes.map((bytes) => pool.withBytes(bytes)(Effect.sleep("5 millis"))),
      { concurrency: "unbounded" },
    ),
  )

describe("the mesh memory pool", () => {
  it("never lets concurrent meshes reserve more than it holds", async () => {
    const pool = makeMemoryPool(10e9)
    await crowd(pool, [4e9, 4e9, 4e9, 4e9])
    expect(pool.peak()).toBe(8e9)
  })

  it("lets a mesh larger than the pool run alone rather than wait forever", async () => {
    const pool = makeMemoryPool(4e9)
    await crowd(pool, [6e9, 1e9])
    expect(pool.peak()).toBe(4e9)
  })

  it("is one pool for the whole process, sized from the machine", () => {
    expect(meshMemory.total).toBeGreaterThan(0)
  })
})
