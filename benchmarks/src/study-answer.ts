import { RunAnsweredSchema, type StaticSummary, StaticSummarySchema } from "@loadpath/contracts"
import { Schema } from "effect"

const isRunAnswered = Schema.is(RunAnsweredSchema)
const isStaticSummary = Schema.is(StaticSummarySchema)

/**
 * The static summary in study.run's answer, checked against the contract rather than cast, so a
 * change to the answer's shape fails here with its reason instead of deep inside a benchmark.
 */
export const staticSummaryOf = (
  value: unknown,
):
  | { readonly ok: true; readonly summary: StaticSummary }
  | { readonly ok: false; readonly failure: string } =>
  isRunAnswered(value) && isStaticSummary(value.summary)
    ? { ok: true, summary: value.summary }
    : {
        ok: false,
        failure: `study.run answered an unexpected value (not a RunAnswered with a static summary): ${JSON.stringify(value).slice(0, 200)}`,
      }
