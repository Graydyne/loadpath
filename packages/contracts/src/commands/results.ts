import { Schema } from "effect"

/*
 * Reading a run's results: the summary, probes, pictures, tables and files. Each command's schema
 * lives in results/<command>.ts, so the specs that change one own its file alone.
 */

export const ResultsSummarySchema = Schema.Struct({ cmd: Schema.Literal("results.summary") })

/** results.compare: the last run against the run before it, which the session keeps. */
export const ResultsCompareSchema = Schema.Struct({ cmd: Schema.Literal("results.compare") })
export type ResultsCompare = typeof ResultsCompareSchema.Type

export * from "./results/probe"
export * from "./results/clip"
export * from "./results/render"
export * from "./results/list"
export * from "./results/export"
