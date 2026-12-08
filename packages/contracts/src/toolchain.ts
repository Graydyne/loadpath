import { Schema, Struct } from "effect"
import { formatGrowth, formatNumber } from "./format"

/*
 * The tools behind a run's numbers (WB-toolchain): every summary carries the stamp, and a rerun on
 * another toolchain carries what changed since the last run, so a moved peak is never a mystery.
 */

/** A release number as the tool prints it, digits and dots only: "2.24", "4.15.2". */
export const VersionSchema = Schema.String.check(Schema.isPattern(/^\d+(\.\d+)*$/)).pipe(
  Schema.brand("Version"),
)
export type Version = typeof VersionSchema.Type

/** CalculiX's linear equation solvers Loadpath runs (solver-calculix `LinearSolver`). */
export const LINEAR_SOLVERS = ["pastix", "spooles", "iterative-scaling"] as const
export type LinearSolverName = (typeof LINEAR_SOLVERS)[number]

/** Element types the mesher writes: second-order tetrahedra. */
export const ELEMENT_TYPES = ["C3D10"] as const
export type ElementType = (typeof ELEMENT_TYPES)[number]

export const ToolchainStampSchema = Schema.Struct({
  loadpath: VersionSchema,
  /** CalculiX, as `ccx -v` prints it; null when it printed no release. */
  ccx: Schema.NullOr(VersionSchema),
  /** Null when the run was refused before CalculiX solved anything (the part was not held). */
  linearSolver: Schema.NullOr(Schema.Literals(LINEAR_SOLVERS)),
  gmsh: VersionSchema,
  /** OpenCASCADE, the geometry kernel Gmsh reads STEP files with. */
  occ: VersionSchema,
  elementType: Schema.Literals(ELEMENT_TYPES),
  /** The global element size the run meshed with, mm. */
  meshSize: Schema.Finite.check(Schema.isGreaterThan(0)),
}).annotate({ identifier: "ToolchainStamp" })
export type ToolchainStamp = typeof ToolchainStampSchema.Type

/** Each stamp field as people read it; `tool` fields decide whether the toolchain changed. */
const FIELDS: {
  readonly [K in keyof ToolchainStamp]: {
    readonly label: string
    readonly tool: boolean
    readonly text: (value: ToolchainStamp[K]) => string
  }
} = {
  loadpath: { label: "Loadpath", tool: true, text: String },
  ccx: { label: "CalculiX", tool: true, text: (v) => v ?? "version unknown" },
  linearSolver: {
    label: "linear solver",
    tool: true,
    text: (s) => (s === null ? "none" : SOLVER_NAMES[s]),
  },
  gmsh: { label: "Gmsh", tool: true, text: String },
  occ: { label: "OpenCASCADE", tool: true, text: String },
  elementType: { label: "element type", tool: true, text: String },
  // The mesh size follows the setup, so it is said when it moved but never decides alone.
  meshSize: { label: "mesh size", tool: false, text: (mm) => `${formatNumber(mm)} mm` },
}

/** Each linear solver as people read it. */
export const SOLVER_NAMES: { readonly [K in LinearSolverName]: string } = {
  pastix: "PaStiX",
  spooles: "SPOOLES",
  "iterative-scaling": "iterative scaling",
}

const KEYS: readonly (keyof ToolchainStamp)[] = Struct.keys(FIELDS)

const fieldText = <K extends keyof ToolchainStamp>(stamp: ToolchainStamp, key: K): string =>
  FIELDS[key].text(stamp[key])

/** The stamp as label/value rows, in a fixed order: what the report and the CLI print. */
export const toolchainRows = (
  stamp: ToolchainStamp,
): readonly { readonly label: string; readonly value: string }[] =>
  KEYS.map((key) => ({ label: FIELDS[key].label, value: fieldText(stamp, key) }))

/** True when a tool, the linear solver or the element type differs (not the mesh size alone). */
export const toolchainDiffers = (a: ToolchainStamp, b: ToolchainStamp): boolean =>
  KEYS.some((key) => FIELDS[key].tool && a[key] !== b[key])

/** The last run kept with the study: what a rerun is compared with. */
export const LastRunSchema = Schema.Struct({
  toolchain: ToolchainStampSchema,
  /** The trusted von Mises peak, MPa; null when that run had none. */
  trustedPeak: Schema.NullOr(Schema.Finite),
})
export type LastRun = typeof LastRunSchema.Type

/** The last run as a rerun sees it: whether the study's setup is still the one it solved. */
export interface PreviousRun extends LastRun {
  readonly sameSetup: boolean
}

const ToolchainChangeSchema = Schema.Struct({
  previous: ToolchainStampSchema,
  trustedPeak: Schema.NullOr(Schema.Finite),
  /** False when the setup changed as well, so the peak moved for more than the toolchain. */
  sameSetup: Schema.Boolean,
})

/** `run` on every summary: the tools it ran on and, on another toolchain, the last run's. */
export const RunInfoSchema = Schema.Struct({
  toolchain: ToolchainStampSchema,
  /** Null on a first run and whenever the toolchain is the last run's. */
  change: Schema.NullOr(ToolchainChangeSchema),
})
  .check(
    Schema.makeFilter(
      (r) =>
        r.change === null ||
        toolchainDiffers(r.change.previous, r.toolchain) ||
        "a change must name a toolchain that differs from this run's",
    ),
  )
  .annotate({ identifier: "RunInfo" })
export type RunInfo = typeof RunInfoSchema.Type

/** A run's `run` block: its stamp, and the last run's when the toolchain differs from it. */
export const runInfo = (toolchain: ToolchainStamp, previous: PreviousRun | null): RunInfo => ({
  toolchain,
  change:
    previous !== null && toolchainDiffers(previous.toolchain, toolchain)
      ? {
          previous: previous.toolchain,
          trustedPeak: previous.trustedPeak,
          sameSetup: previous.sameSetup,
        }
      : null,
})

const peakText = (mpa: number): string => `${formatNumber(mpa)} MPa`

/**
 * What changed since the last run and how far the trusted peak moved, in one sentence; null when
 * the toolchain is the last run's. `trustedPeak` is this run's, MPa.
 */
export const runChangeSentence = (run: RunInfo, trustedPeak: number | null): string | null => {
  const change = run.change
  if (change === null) return null
  const changed = KEYS.filter((key) => change.previous[key] !== run.toolchain[key]).map(
    (key) =>
      `${FIELDS[key].label} ${fieldText(change.previous, key)} → ${fieldText(run.toolchain, key)}`,
  )
  const before = change.trustedPeak
  const moved =
    before === null || trustedPeak === null
      ? "one of the two runs has no trusted peak to compare"
      : peakText(before) === peakText(trustedPeak)
        ? `the trusted peak did not move (${peakText(trustedPeak)})`
        : `the trusted peak moved from ${peakText(before)} to ${peakText(trustedPeak)} (${formatGrowth(((trustedPeak - before) / before) * 100)})`
  const setup = change.sameSetup
    ? ""
    : " The setup changed too, so not all of that is the toolchain's."
  return `Since the last run the toolchain changed (${changed.join(", ")}); ${moved}.${setup}`
}

/** The tools on this machine, asked directly, for a draft issue with or without a run. */
export interface ToolVersions {
  readonly loadpath: Version
  /** Null when the tool was not found or did not say its version. */
  readonly ccx: Version | null
  /** The linear solvers that ccx has linked. */
  readonly linearSolvers: readonly LinearSolverName[]
  readonly gmsh: Version | null
  readonly occ: Version | null
}

/**
 * True when the tools installed here would solve on the toolchain `stamp` records: the same
 * releases, with the linear solver it used linked. Results kept from another machine's tools are
 * that machine's answer: running again here solves, so the run says what the toolchain changed.
 */
export const toolsMatch = (stamp: ToolchainStamp, installed: ToolVersions): boolean =>
  stamp.loadpath === installed.loadpath &&
  stamp.ccx === installed.ccx &&
  stamp.gmsh === installed.gmsh &&
  stamp.occ === installed.occ &&
  (stamp.linearSolver === null || installed.linearSolvers.includes(stamp.linearSolver))

const found = (name: string, version: Version | null): string =>
  version === null ? `${name} not found` : `${name} ${version}`

/** "Loadpath 0.0.0 · CalculiX 2.24 (PaStiX, SPOOLES) · Gmsh 4.15.2 · OpenCASCADE 8.0.2". */
export const toolVersionsText = (t: ToolVersions): string =>
  [
    found("Loadpath", t.loadpath),
    `${found("CalculiX", t.ccx)}${t.linearSolvers.length === 0 ? "" : ` (${t.linearSolvers.map((s) => SOLVER_NAMES[s]).join(", ")})`}`,
    found("Gmsh", t.gmsh),
    found("OpenCASCADE", t.occ),
  ].join(" · ")
