import { Result, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  ANALYSIS_TITLE,
  ANALYSIS_TYPES,
  type AnalysisTable,
  type AnalysisType,
  AnalysisSettingsSchema,
  CRITERIA_KEYS,
  CRITERION_KEYS,
  StudySetSchema,
  type SummaryTable,
  parseCycles,
} from "../src"

/* The analysis type: settings per type, and the tables every layer keys by it. */

describe("analysis settings", () => {
  it("decode each type's own criteria", () => {
    const decode = Schema.decodeUnknownSync(AnalysisSettingsSchema)
    expect(
      decode({ type: "static", criteria: { targetSafetyFactor: 2, maxDisplacement: null } }),
    ).toMatchObject({ type: "static" })
    expect(
      decode({
        type: "modal",
        modes: 6,
        range: null,
        criteria: { minFrequency: "100 Hz", avoid: [{ from: "45 Hz", to: "55 Hz" }] },
      }),
    ).toMatchObject({ criteria: { minFrequency: { value: 100 } } })
  })

  it("refuse a criterion from another type: a frequency study has no safety factor", () => {
    // As commands decode: a key the type does not have is an error, not dropped.
    expect(() =>
      Schema.decodeUnknownSync(AnalysisSettingsSchema)(
        {
          type: "modal",
          modes: 6,
          range: null,
          criteria: { targetSafetyFactor: 2, minFrequency: null, avoid: [] },
        },
        { onExcessProperty: "error" },
      ),
    ).toThrow()
  })

  it("refuse an avoided band that ends before it starts", () => {
    expect(() =>
      Schema.decodeUnknownSync(AnalysisSettingsSchema)({
        type: "modal",
        modes: 6,
        range: null,
        criteria: { minFrequency: null, avoid: [{ from: "55 Hz", to: "45 Hz" }] },
      }),
    ).toThrow()
  })
})

/** A count of cycles as parsed, without its text. */
const cycles = (s: string) => Result.map(parseCycles(s), (c) => c.value)

describe("the types declared ahead of their builds", () => {
  const decode = Schema.decodeUnknownSync(AnalysisSettingsSchema)

  it("decode a transient thermal study's duration and start temperature", () => {
    expect(
      decode({
        type: "transientThermal",
        duration: "10 min",
        initialTemperature: "20 °C",
        criteria: { maxTemperature: "100 °C" },
      }),
    ).toMatchObject({ duration: { value: 600 }, criteria: { maxTemperature: { text: "100 °C" } } })
  })

  it("decode a fatigue study's cycle, and refuse a ratio past 0.95", () => {
    expect(
      decode({
        type: "fatigue",
        cycle: { kind: "ratio", ratio: -0.5 },
        criteria: { minLife: "1e6" },
      }),
    ).toMatchObject({ cycle: { ratio: -0.5 }, criteria: { minLife: { value: 1e6 } } })
    expect(() =>
      decode({ type: "fatigue", cycle: { kind: "ratio", ratio: 1 }, criteria: { minLife: null } }),
    ).toThrow()
  })

  it("read a fatigue study saved before its settings existed with their defaults", () => {
    // The shape a v4 file held before the fatigue build: type, cycle and minLife only.
    expect(
      decode({ type: "fatigue", cycle: { kind: "reversed" }, criteria: { minLife: "1e6" } }),
    ).toMatchObject({
      surface: "machined",
      reliability: 0.9,
      meanStress: "goodman",
      measure: "signedVonMises",
      loading: "axial",
      size: null,
      blocks: [],
      criteria: { minLife: { value: 1e6 }, targetSafetyFactor: null },
    })
  })

  it("read a number of cycles as written, whole and at least one", () => {
    expect(cycles("1e6")).toEqual(Result.succeed(1e6))
    expect(cycles("2 million")).toEqual(Result.succeed(2e6))
    expect(cycles("250000")).toEqual(Result.succeed(250_000))
    for (const bad of ["0", "1.5", "-3", "lots", "1e6 N", "1e400"])
      expect(Result.isFailure(parseCycles(bad)), bad).toBe(true)
  })

  it("let study.set take every criterion, including the new ones", () => {
    expect(Object.keys(StudySetSchema.fields)).toEqual(expect.arrayContaining([...CRITERION_KEYS]))
    expect(CRITERIA_KEYS.fatigue).toEqual(["minLife", "targetSafetyFactor"])
  })
})

describe("per-type tables", () => {
  it("name every type", () => {
    expect(Object.keys(ANALYSIS_TITLE).toSorted()).toEqual([...ANALYSIS_TYPES].toSorted())
  })

  it("do not compile without an entry for a new type", () => {
    type Wider = AnalysisType | "acoustic"
    // @ts-expect-error: a table keyed by the types has no "acoustic" entry.
    const titles: { readonly [K in Wider]: string } = ANALYSIS_TITLE
    // Type-level only: compiled, never called.
    const tables = (table: AnalysisTable<number>, summaries: SummaryTable<number>) => {
      // @ts-expect-error: the same for an analysis table...
      const wider: { readonly [K in Wider]: unknown } = table
      // @ts-expect-error: ...and for a results table.
      const widerSummaries: { readonly [K in Wider]: unknown } = summaries
      return [wider, widerSummaries]
    }
    expect(titles).toBeDefined()
    expectTypeOf(tables).toBeFunction()
  })
})
