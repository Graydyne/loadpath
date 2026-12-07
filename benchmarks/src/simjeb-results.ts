import { Result, Schema } from "effect"
import { simjebBlock } from "./report.ts"
import type { BracketRun } from "./simjeb.ts"

/*
 * The published SimJEB results: benchmarks/simjeb.json, committed next to REPORT.md, whose SimJEB
 * section is rendered from it. The runs folder is git-ignored scratch, so it cannot be what a
 * rerun of a few brackets merges into: on a fresh checkout it holds only those brackets. Only
 * numbers derived from the dataset are stored here, never its CAD files. A load case the harness
 * itself failed on (it could not read an answer) cannot be stored: the schema has no such state.
 */

const Finite = Schema.Finite
const Peaks = Schema.Struct({
  optistruct: Finite,
  c3d4: Schema.NullOr(Finite),
  c3d10: Schema.NullOr(Finite),
})
const Loadpath = Schema.Union([
  Schema.Struct({
    ran: Schema.Literal(false),
    stoppedBy: Schema.Literal("loadpath"),
    failure: Schema.String,
    seconds: Finite,
  }),
  Schema.Struct({
    ran: Schema.Literal(true),
    displacement: Finite,
    vonMises: Schema.NullOr(Finite),
    stress: Schema.NullOr(
      Schema.Struct({ trusted: Finite, median: Finite, hotspot: Schema.Struct({ error: Finite }) }),
    ),
    convergence: Schema.Struct({
      status: Schema.Literals(["pass", "warn", "fail"]),
      growthPct: Schema.NullOr(Finite),
    }),
    seconds: Finite,
  }),
])
const Case = Schema.Struct({
  key: Schema.Literals(["ver", "hor", "dia", "tor"]),
  peaks: Peaks,
  loadpath: Loadpath,
})
const Run = Schema.Struct({
  id: Schema.Int,
  meshSize: Schema.String,
  reference: Schema.Struct({ c3d10: Schema.Struct({ failure: Schema.NullOr(Schema.String) }) }),
  failure: Schema.NullOr(Schema.String),
  cases: Schema.Array(Case),
})
const File = Schema.Struct({ runs: Schema.Array(Run) })

/** One bracket at one mesh size, as the report shows it. */
export type PublishedRun = typeof Run.Type
export type PublishedCase = typeof Case.Type

/** benchmarks/simjeb.json's text, or why it is not a valid results file. */
export const decodePublished = (text: string): Result.Result<readonly PublishedRun[], string> => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return Result.fail(`not JSON: ${String(error)}`)
  }
  return Result.mapBoth(Schema.decodeUnknownResult(File)(raw), {
    onSuccess: (file) => file.runs,
    onFailure: (issue) => String(issue),
  })
}

/** The file's text: only the fields the report shows, so a full run and a restored one agree. */
export const encodePublished = (runs: readonly PublishedRun[]): string =>
  `${JSON.stringify(Schema.encodeSync(File)({ runs }), null, 2)}\n`

/** The bracket ids in the SimJEB section of a REPORT.md, in table order. */
export const reportedBrackets = (report: string): number[] =>
  simjebBlock(report)
    .split("\n")
    .flatMap((line) => {
      const id = /^\|\s*(\d+)\s*\|\s*(?:ver|all)\s*\|/.exec(line)?.[1]
      return id === undefined ? [] : [Number(id)]
    })

const sameRun = (a: PublishedRun, b: PublishedRun) => a.id === b.id && a.meshSize === b.meshSize

/** `run` as published, or the load cases ("379 ver") the harness failed on, which cannot be. */
const publishable = (run: BracketRun): Result.Result<PublishedRun, string[]> => {
  const cases: PublishedCase[] = []
  const harness: string[] = []
  for (const c of run.cases) {
    if (c.loadpath.ran || c.loadpath.stoppedBy === "loadpath")
      cases.push({
        ...c,
        loadpath: c.loadpath.ran ? c.loadpath : { ...c.loadpath, stoppedBy: "loadpath" },
      })
    else harness.push(`${run.id} ${c.key}`)
  }
  return harness.length === 0 ? Result.succeed({ ...run, cases }) : Result.fail(harness)
}

/** The references `before` had that `after` has lost, as "379 ver C3D10". */
const lostReferences = (before: PublishedRun, after: PublishedRun): string[] =>
  before.cases.flatMap((old) => {
    const now = after.cases.find((c) => c.key === old.key)
    return (["c3d4", "c3d10"] as const).flatMap((order) =>
      old.peaks[order] !== null && (now === undefined || now.peaks[order] === null)
        ? [`${before.id} ${old.key} ${order.toUpperCase()}`]
        : [],
    )
  })

/**
 * The published runs with `fresh` merged in: a run replaces the published one of its bracket and
 * mesh size where it stood, a new one is added at the end. It fails, saying why, when publishing
 * would drop a bracket `report` (the current REPORT.md) shows, or a CalculiX reference a published
 * bracket had (a rerun with `--part loadpath` reads references from the local cache only), or when
 * the harness failed on a load case: that is not Loadpath's outcome, so it is not published.
 */
export const mergePublished = (
  published: readonly PublishedRun[],
  runs: readonly BracketRun[],
  report: string,
): Result.Result<PublishedRun[], string> => {
  const checked = runs.map(publishable)
  const harness = checked.flatMap((r) => (Result.isFailure(r) ? r.failure : []))
  if (harness.length > 0) {
    return Result.fail(
      `harness error on ${harness.join(", ")}: the benchmark could not read Loadpath's answer, which says nothing about Loadpath. Fix the harness (see report-loadpath.json) and run those brackets again.`,
    )
  }
  const fresh = checked.flatMap((r) => (Result.isSuccess(r) ? [r.success] : []))
  const merged = published.map((old) => fresh.find((run) => sameRun(run, old)) ?? old)
  for (const run of fresh) if (!merged.some((m) => sameRun(m, run))) merged.push(run)
  const missing = reportedBrackets(report).filter((id) => !merged.some((r) => r.id === id))
  const lost = published.flatMap((old) => {
    const now = fresh.find((run) => sameRun(run, old))
    return now === undefined ? [] : lostReferences(old, now)
  })
  const problems = [
    ...(missing.length === 0
      ? []
      : [
          `REPORT.md shows brackets ${missing.join(", ")}, which benchmarks/simjeb.json does not hold; publishing would drop them. Restore simjeb.json from git, or run those brackets too.`,
        ]),
    ...(lost.length === 0
      ? []
      : [
          `the CalculiX references of ${lost.join(", ")} are published but not solved in this checkout's cache; publishing would drop them. Run bench:simjeb --ids ${[...new Set(lost.map((l) => l.split(" ")[0]))].join(",")} --part references first.`,
        ]),
  ]
  return problems.length === 0 ? Result.succeed(merged) : Result.fail(problems.join("\n"))
}
