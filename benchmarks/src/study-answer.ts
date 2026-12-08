import {
  type ResultSummary,
  RunAnsweredSchema,
  type StaticSummary,
  StaticSummarySchema,
} from "@loadpath/contracts"
import { Schema } from "effect"

const isRunAnswered = Schema.is(RunAnsweredSchema)
const isStaticSummary = Schema.is(StaticSummarySchema)

type Answered<S> =
  { readonly ok: true; readonly summary: S } | { readonly ok: false; readonly failure: string }

/**
 * The summary in study.run's answer, of any study type, checked against the contract rather
 * than cast, so a change to the answer's shape fails here with its reason instead of deep inside
 * a benchmark.
 */
export const answeredSummary = (value: unknown): Answered<ResultSummary> =>
  isRunAnswered(value)
    ? { ok: true, summary: value.summary }
    : {
        ok: false,
        failure: `study.run answered an unexpected value (not a RunAnswered): ${JSON.stringify(value).slice(0, 200)}`,
      }

/** The static summary in study.run's answer, for the benches that run static studies only. */
export const staticSummaryOf = (value: unknown): Answered<StaticSummary> =>
  isRunAnswered(value) && isStaticSummary(value.summary)
    ? { ok: true, summary: value.summary }
    : {
        ok: false,
        failure: `study.run answered an unexpected value (not a RunAnswered with a static summary): ${JSON.stringify(value).slice(0, 200)}`,
      }
