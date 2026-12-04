import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  ANALYSIS_TITLE,
  ANALYSIS_TYPES,
  type AnalysisTable,
  type AnalysisType,
  AnalysisSettingsSchema,
  type SummaryTable,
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

describe("per-type tables", () => {
  it("name every type", () => {
    expect(Object.keys(ANALYSIS_TITLE).toSorted()).toEqual([...ANALYSIS_TYPES].toSorted())
  })

  it("do not compile without an entry for a new type", () => {
    type Wider = AnalysisType | "acoustic"
    // @ts-expect-error: a table keyed by the types has no "acoustic" entry.
    const titles: { readonly [K in Wider]: string } = ANALYSIS_TITLE
    const table = {} as AnalysisTable<number>
    // @ts-expect-error: the same for an analysis table...
    const wider: { readonly [K in Wider]: unknown } = table
    const summaries = {} as SummaryTable<number>
    // @ts-expect-error: ...and for a results table.
    const widerSummaries: { readonly [K in Wider]: unknown } = summaries
    expect([titles, wider, widerSummaries]).toHaveLength(3)
  })
})
