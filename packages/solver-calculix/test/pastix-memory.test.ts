import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { estimatePastixBytes } from "../src/solve.ts"

/*
 * The PaStiX memory estimate decides when a solve falls back to the slow iterative solver, so it
 * must sit above every measured peak by about 1.3x, and not far above the large ones, where the
 * choice is made. pastix-memory.json holds peak memory footprints measured with
 * scripts/measure-solver-memory.sh (one solve at a time, 8 threads, as the product runs ccx).
 * The footprint, not the resident set: on a SimJEB bracket it was 1.4x the RSS. The previous
 * estimate was fitted to two points and fell below the solid shaft's peak at 100k nodes (0.93x).
 * Memory per node depends on the part's shape (a solid shaft needs 22 kB per node at 100k, a
 * bracket 17 kB), so a node-count estimate is set by the solid parts.
 */

const MeasurementSchema = Schema.Struct({
  label: Schema.String,
  nodes: Schema.Finite,
  peakFootprintBytes: Schema.Finite,
})
type Measurement = typeof MeasurementSchema.Type

const { measurements } = Schema.decodeUnknownSync(
  Schema.Struct({ measurements: Schema.Array(MeasurementSchema) }),
)(JSON.parse(readFileSync(join(import.meta.dirname, "pastix-memory.json"), "utf8")))

const margin = (m: Measurement) => estimatePastixBytes(m.nodes) / m.peakFootprintBytes

describe("estimatePastixBytes against measured peaks", () => {
  it.each(measurements.map((m) => [`${m.label}, ${m.nodes} nodes`, m] as const))(
    "is 1.25x the measured peak or more, and at most 1.9x from 100k nodes: %s",
    (_, m) => {
      expect(margin(m)).toBeGreaterThan(1.25)
      expect(margin(m)).toBeLessThan(m.nodes >= 100_000 ? 1.9 : 3.5)
    },
  )

  it("keeps about a 1.3x margin over the tightest measurement", () => {
    const tightest = Math.min(...measurements.map(margin))
    expect(tightest).toBeGreaterThan(1.25)
    expect(tightest).toBeLessThan(1.4)
  })
})
