import { StudySnapshotSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { criteriaOf, snapshotFixture, summaryFixture } from "../src/gallery/fixtures"
import {
  RESULTS_FROM_ANOTHER_VERSION,
  protocolViolation,
  versionMismatch,
} from "../src/protocol/rpc"
import { decodeSnapshot } from "../src/protocol/snapshot-decode"

/*
 * A snapshot the app cannot fully read. Results made by another version (an older server, kept
 * results) must not blank the app: the study opens without them and says to run again. And no
 * error a person sees carries the decoder's key path.
 */

const solved = () =>
  snapshotFixture({
    results: summaryFixture({ criteria: criteriaOf(2), vonMises: 120, displacement: 0.1 }),
  })

/** The snapshot as JSON, as the server sends it. */
const wire = (): Record<string, unknown> =>
  Schema.encodeSync(StudySnapshotSchema)(solved()) as unknown as Record<string, unknown>

/** A JSON key path as decoders print it: ["results"]["summary"]. */
const KEY_PATH = /\["[^"]+"\]/

describe("a snapshot from another version", () => {
  it("opens without results it cannot read, and says to run again", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const raw = wire()
    const results = raw["results"] as { summary: Record<string, unknown> }
    // A design standing from a build before `kind`: the toast the founder saw.
    results.summary["design"] = { line: "Candidate 1: 263 g.", candidate: {}, best: null }
    const snap = decodeSnapshot(raw)
    expect(snap.results).toBeNull()
    expect(snap.resultsNote).toBe(RESULTS_FROM_ANOTHER_VERSION)
    expect(snap.items.length).toBeGreaterThan(0)
  })

  it("reads a current snapshot as it is", () => {
    expect(decodeSnapshot(wire()).results).not.toBeNull()
  })

  it("never shows a person the decoder's key path", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const thrown = (() => {
      try {
        decodeSnapshot({ ...wire(), items: "not a list" })
      } catch (e) {
        return e as { message: string; fix: string }
      }
      return null
    })()
    expect(thrown).not.toBeNull()
    const errors = [
      thrown,
      protocolViolation("snapshot", 'Missing key at ["results"]["summary"]["design"]["kind"]'),
      versionMismatch({ version: "0.1.8" }),
    ]
    for (const e of errors) {
      expect(e?.message).not.toMatch(KEY_PATH)
      expect(e?.fix).not.toMatch(KEY_PATH)
    }
  })
})
