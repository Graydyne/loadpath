import { readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { formatNumber, formatPercent } from "@loadpath/contracts"

/*
 * `bun run bench:import`: does Loadpath import and mesh messy real-world STEP files? One file at a
 * time, each with the product's automatic mesh, over local corpora that are never committed:
 * .local/models/dirty (ABC sample), .local/models/nist (NIST MBE PMI models), one NASA CRM wing
 * section (.local/models/nasa-crm/derived) and the SimJEB
 * brackets cached in benchmarks/runs/simjeb-data. Sources and licences: .local/models/SOURCES.md.
 */

/** Where a file failed: it never imported, or it imported but did not mesh. */
export type Stage = "import" | "mesh"

export interface FileRun {
  /** Path relative to the repo root. */
  readonly file: string
  readonly corpus: string
  readonly import:
    | {
        readonly ok: true
        readonly seconds: number
        readonly faces: number
        readonly repairs: readonly string[]
        readonly issues: Readonly<Record<string, number>>
      }
    | {
        readonly ok: false
        readonly seconds: number
        readonly code: string
        readonly message: string
      }
  readonly mesh:
    | {
        readonly ok: true
        readonly seconds: number
        readonly elements: number
        readonly minSICN: number
        readonly surfaceFixes: readonly string[]
      }
    | {
        readonly ok: false
        readonly seconds: number
        readonly code: string
        readonly message: string
      }
    | null
}

const STEP = /\.(step|stp)$/i

/** Every STEP file below `dir`, sorted, or none when it does not exist. */
export const stepFiles = (dir: string): string[] => {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  return entries.toSorted().flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? stepFiles(path) : STEP.test(name) ? [path] : []
  })
}

export interface Corpus {
  readonly name: string
  readonly files: readonly string[]
}

/** The corpora this checkout has, relative to the repo root `root`. */
export const corpora = (root: string): Corpus[] =>
  [
    { name: "abc", files: stepFiles(join(root, ".local/models/dirty/abc/sample")) },
    {
      name: "nist",
      files: stepFiles(join(root, ".local/models/nist/extract")).filter(
        (f) => !f.includes("__MACOSX"),
      ),
    },
    // One closed, self-intersecting solid of 789 faces, cut from the NASA CRM (real-models agent).
    {
      name: "nasa-crm",
      files: stepFiles(join(root, ".local/models/nasa-crm/derived")).slice(0, 1),
    },
    {
      name: "simjeb",
      files: stepFiles(join(root, "benchmarks/runs/simjeb-data")).filter((f) =>
        f.endsWith("part.step"),
      ),
    },
  ].filter((c) => c.files.length > 0)

export const fileKey = (root: string, path: string): string => relative(root, path)

export interface Rate {
  readonly passed: number
  readonly total: number
}

export interface Summary {
  readonly corpus: string
  readonly import: Rate
  /** Files that imported and meshed, out of all files. */
  readonly mesh: Rate
  readonly medianImportSeconds: number | null
  readonly medianMeshSeconds: number | null
}

const median = (values: readonly number[]): number | null => {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? null)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

/** Success rates and median times, per corpus and over all ("all"). */
export const summarise = (runs: readonly FileRun[]): Summary[] => {
  const names = [...new Set(runs.map((r) => r.corpus))]
  const one = (corpus: string, rows: readonly FileRun[]): Summary => ({
    corpus,
    import: { passed: rows.filter((r) => r.import.ok).length, total: rows.length },
    mesh: { passed: rows.filter((r) => r.mesh?.ok === true).length, total: rows.length },
    medianImportSeconds: median(rows.filter((r) => r.import.ok).map((r) => r.import.seconds)),
    medianMeshSeconds: median(rows.flatMap((r) => (r.mesh?.ok === true ? [r.mesh.seconds] : []))),
  })
  return [
    ...names.map((n) =>
      one(
        n,
        runs.filter((r) => r.corpus === n),
      ),
    ),
    one("all", runs),
  ]
}

const rate = (r: Rate): string =>
  `${r.passed}/${r.total} (${formatPercent(r.total === 0 ? 0 : (100 * r.passed) / r.total)})`

const seconds = (s: number | null): string => (s === null ? "—" : `${formatNumber(s, 3)} s`)

/** Where a run stopped, and why, in one cell. */
export const outcome = (r: FileRun): string => {
  if (!r.import.ok) return `import failed: ${r.import.code}`
  if (r.mesh === null) return "not meshed"
  if (!r.mesh.ok) return `mesh failed: ${r.mesh.code}`
  return "ok"
}

export const markdown = (runs: readonly FileRun[]): string => {
  const lines = [
    "| Corpus | Imported | Meshed | Median import | Median mesh |",
    "| --- | --- | --- | --- | --- |",
    ...summarise(runs).map(
      (s) =>
        `| ${s.corpus} | ${rate(s.import)} | ${rate(s.mesh)} | ${seconds(s.medianImportSeconds)} | ${seconds(s.medianMeshSeconds)} |`,
    ),
    "",
    "| File | Outcome | Import | Mesh | Repairs, issues, surface fixes |",
    "| --- | --- | --- | --- | --- |",
    ...runs.map((r) => {
      const notes = [
        ...(r.import.ok ? r.import.repairs : [r.import.message]),
        ...(r.import.ok
          ? Object.entries(r.import.issues).map(([kind, n]) => `${formatNumber(n)} ${kind}`)
          : []),
        ...(r.mesh === null ? [] : r.mesh.ok ? r.mesh.surfaceFixes : [r.mesh.message]),
      ]
        .join("; ")
        .replaceAll("|", "/")
      return `| ${r.file} | ${outcome(r)} | ${seconds(r.import.seconds)} | ${seconds(r.mesh?.seconds ?? null)} | ${notes} |`
    }),
  ]
  return `${lines.join("\n")}\n`
}
