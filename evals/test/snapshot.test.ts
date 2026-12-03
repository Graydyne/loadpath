import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { decodeSnapshot } from "../src/snapshot.ts"

/* The eval snapshot reads the geometry states the session really reports (contracts' StudySnapshot). */
const hook = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixtures", "hook-final.json"), "utf8"),
) as Record<string, unknown>

describe("decodeSnapshot", () => {
  it("accepts a study whose geometry is detached or not loaded", () => {
    const detached = { ...hook, geometry: { status: "detached", path: "bracket.step" } }
    expect(Result.isSuccess(decodeSnapshot(detached))).toBe(true)
    expect(Result.isSuccess(decodeSnapshot({ ...hook, geometry: { status: "none" } }))).toBe(true)
  })

  it("rejects a geometry state the session never reports", () => {
    expect(Result.isFailure(decodeSnapshot({ ...hook, geometry: { status: "failed" } }))).toBe(true)
  })
})
