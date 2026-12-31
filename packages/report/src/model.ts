import {
  anchorWords,
  type Author,
  convert,
  diffLine,
  formatClockTime,
  formatCount,
  formatDateTime,
  formatFactor,
  formatNumber,
  formatPercent,
  isSameDay,
  matchSummary,
  personWords,
  plural,
  type ResultSummary,
  standardsTitle,
  staticResultsOf,
  summaryRunChange,
  tidyNumbers,
  toolchainRows,
  isPerson,
} from "@loadpath/contracts"
import { type HeadlineParts, splitHeadline } from "@loadpath/study"
import { REPORT_SECTIONS } from "./analysis-sections"
import {
  KNOWN_IMAGES,
  type ReportMaterial,
  type ReportModelInput,
  type ReportSetupItem,
} from "./input"

/*
 * The report as plain typed data: every sentence and number already written. The exported HTML
 * (`toHtml`) and the app's report page both render this, so they cannot say different things.
 */

type Check = ResultSummary["quality"]["checks"][number]
type Badge = ResultSummary["quality"]["badge"]

export interface ReportCheck {
  readonly id: Check["id"]
  readonly label: string
  readonly status: Check["status"]
  /** Under 50 characters, for the verdict card: the number that matters and nothing else. */
  readonly line: string
  /** The report row: the line for a pass, the server's sentence when it needs saying. */
  readonly text: string
}

export interface ReportVerdict {
  readonly headline: HeadlineParts
  readonly detail: string
  /** "Trusted", "Trusted with caveats", "Not trusted". */
  readonly quality: string
  /**
   * The quality word and why: "Trusted with caveats: 1 sharp edge left out.", "Not trusted: the
   * equilibrium and mesh quality checks failed.", "Trusted: every quality check passed."
   */
  readonly trust: string
  readonly badge: Badge
  readonly notes: readonly string[]
}

export interface ReportKeyResult {
  readonly quantity: string
  readonly line: string
}

/** Fx, Fy, Fz and the resultant, formatted to one shared number of decimals. */
export type ForceCells = readonly [string, string, string, string]

export interface ReportReactions {
  readonly rows: readonly { readonly name: string; readonly cells: ForceCells }[]
  readonly sum: ForceCells
  readonly applied: ForceCells
}

export interface ReportSingularity {
  /** "The sharp edge by the right hole in the base". */
  readonly place: string
  /** "stress grew +38% on refinement, so it is left out …". */
  readonly text: string
}

/** A plain table: its header and rows, every cell already written. */
export interface ReportTable {
  readonly columns: readonly string[]
  readonly rows: readonly (readonly string[])[]
}

/** A mesh study in the report: what it found, then its meshes as a table. */
export interface ReportMeshStudy extends ReportTable {
  readonly sentence: string
}

/** One line of the document block: "Units", "mm, N, MPa (N/mm²)". */
export interface ReportField {
  readonly label: string
  readonly value: string
  /** A fingerprint, printed in the mono face across the block's full width. */
  readonly code: boolean
}

export interface ReportSetupRow {
  readonly key: string
  /** "Fixed Geometry: Bolt holes". */
  readonly item: string
  /** The row's lead: a file, a material name, an item's sentence. */
  readonly details: string
  /** Facts that each stay on one line: "E 68.9 GPa", "ν 0.33". */
  readonly facts: readonly string[]
  /**
   * A closing sentence: the material's source, or that a suppressed item is not solved. The row
   * reads `details`, the facts joined by " · ", then `note`, each separated by one space.
   */
  readonly note: string | null
  readonly hash: string | null
  /** Null for settings nobody changed. */
  readonly by: Author | null
  readonly suppressed: boolean
}

export interface ReportHistoryRow {
  /** "Dec 2, 2026 at 2:10 PM" for a day's first change, then "2:13 PM", in the reader's clock. */
  readonly time: string
  /** Null when the row above has the same author. */
  readonly author: Author | null
  readonly text: string
}

/** An open review note: where it is, in words, what it says, and the replies under it. */
export interface ReportNote {
  readonly id: string
  /** "The right hole in the base", with how it moved or went when it did. */
  readonly where: string
  readonly text: string
  readonly by: Author
  readonly time: string
  readonly replies: readonly { readonly author: Author; readonly text: string }[]
}

export interface ReportFigure {
  readonly key: string
  /** Figures are numbered in reading order from 1: "Figure 2." starts the caption. */
  readonly number: number
  /** "von Mises stress, N/mm² (MPa), on the undeformed shape. Peak 194.3 MPa at …". */
  readonly caption: string
  readonly bytes: Uint8Array
}

export interface ReportResults {
  readonly verdict: ReportVerdict
  readonly checks: readonly ReportCheck[]
  readonly keyResults: readonly ReportKeyResult[] | "refused"
  /** Null when the run was refused: no numbers. */
  readonly reactions: ReportReactions | null
  /** Null when the run was refused; empty when none were found. */
  readonly singularities: readonly ReportSingularity[] | null
  /** The three-mesh study (study.converge), when one was made of this run. */
  readonly meshStudy: ReportMeshStudy | null
  /** The tools behind the numbers, each "label value": "CalculiX 2.24", "linear solver PaStiX". */
  readonly toolchain: readonly string[]
  /** The same tools as table rows: "CalculiX", "2.24". */
  readonly toolchainRows: readonly { readonly label: string; readonly value: string }[]
  /** "Linear static analysis", "Frequency analysis". */
  readonly analysis: string
  /** "mm, N, MPa (N/mm²)": the units every number in the report is in. */
  readonly units: string
  /** What the analysis type assumes, one limit per sentence. */
  readonly assumptions: readonly string[]
  /** The run's numbers as one table for the appendix; no rows when the run was refused. */
  readonly numbers: ReportTable
}

export interface ReportDocument {
  readonly header: {
    readonly title: string
    readonly part: string
    /** "L-bracket · l-bracket.step · Aluminium 6061-T6". */
    readonly sub: string
    readonly generatedAt: string
    /** generatedAt as the reader's clock says it: "Dec 2, 2026 at 2:31 PM". */
    readonly generated: string
    /** "Linear static analysis"; null before the study has been run. */
    readonly analysis: string | null
  }
  /**
   * The document block under the title: the part, study, analysis, who set it up, units, date and
   * Loadpath version, then the part and study file fingerprints.
   */
  readonly document: readonly ReportField[]
  /** Null before the study has been run. */
  readonly results: ReportResults | null
  /** The part, material, fixtures, loads and pass/fail criteria. */
  readonly setup: readonly ReportSetupRow[]
  /** The mesh and its local refinements. */
  readonly mesh: readonly ReportSetupRow[]
  /** Inputs flagged as implausible when the run started and left as they were. */
  readonly warnings: readonly string[]
  /** Open review notes, oldest first; empty when there are none (no section). */
  readonly notes: readonly ReportNote[]
  readonly history: {
    readonly rows: readonly ReportHistoryRow[]
    /** "The 14 earlier changes are in the study file.", or null when every change is shown. */
    readonly earlier: string | null
  }
  /** The first page's result picture, the setup picture, then the other results' pictures. */
  readonly images: {
    readonly hero: ReportFigure | null
    readonly setup: ReportFigure | null
    readonly results: readonly ReportFigure[]
  }
  readonly footer: { readonly loadpathVersion: string; readonly studyFileSha256: string } | null
  /** Which company standards the result was judged against, and where it departs; null: none. */
  readonly standards: ReportStandards | null
}

/** The company standards section: one sentence naming them, then each deviation. */
export interface ReportStandards {
  /** "Judged against Northbeam Engineering standards v3 (loadpath.standards.json, sha256 …)." */
  readonly sentence: string
  /** One sentence each; empty when the study meets them. */
  readonly deviations: readonly string[]
}

export const NO_DEVIATIONS = "No deviations: the study meets them."

export const REFUSED_RESULTS =
  "No numbers are reported for this run because the quality checks above failed. Fix the problems they name and run the study again."

export const NO_SINGULARITIES =
  "None found. Peak stresses did not keep rising when the mesh was refined locally."

export const DISCLAIMER =
  "Loadpath supports engineering judgment; it does not certify compliance with any code or standard. Whoever signs off the design checks that these assumptions hold for it."

/** Headings, table headers and fixed row names: the same words in every format. */
export const LABELS = {
  checks: "Quality checks",
  checkColumns: ["Result", "Check", "Reason"],
  keyResults: "Key results",
  reactions: "Reaction forces (N)",
  reactionColumns: ["Fixture", "Fx", "Fy", "Fz", "Resultant"],
  sumOfReactions: "Sum of reactions",
  appliedLoads: "Applied loads",
  results: "Results",
  setup: "Setup",
  setupColumns: ["Item", "Details", "Set up by"],
  mesh: "Mesh",
  warnings: "Warnings still standing",
  assumptions: "Assumptions and limits",
  appendixTools: "Appendix A. Solver, mesher and files",
  toolColumns: ["Tool or setting", "Version or value"],
  partFile: "Part file sha256",
  studyFile: "Study file sha256",
  appendixNumbers: "Appendix B. Numbers",
  /** "Set up by" for settings nobody changed. */
  defaultAuthor: "Default",
  singularities: "Stress singularities",
  meshStudy: "Mesh independence",
  history: "Appendix C. Change history",
  historyColumns: ["Time", "By", "Change"],
  notes: "Review notes",
  notesColumns: ["Where", "Note", "By"],
  standards: "Company standards",
  deviations: "Deviations",
} as const

/** A check's result as a word, so print never says it by colour or mark alone. */
export const STATUS_WORD: { readonly [K in Check["status"]]: string } = {
  pass: "Pass",
  warn: "Warning",
  fail: "Fail",
}

export const QUALITY_WORD: { readonly [K in Badge]: string } = {
  green: "Trusted",
  amber: "Trusted with caveats",
  red: "Not trusted",
}

// ---------------------------------------------------------------------------------------------
// Checks

const CHECK_LABEL: { readonly [K in Check["id"]]: string } = {
  rigidBody: "Supports",
  equilibrium: "Equilibrium",
  mesh: "Mesh quality",
  singularity: "Singularities",
  convergence: "Convergence",
  meshIndependence: "Mesh independence",
  solver: "Solver",
  heatBalance: "Heat balance",
  modesFound: "Modes found",
  rigidModes: "Rigid-body modes",
  modeShape: "Mode shapes",
  massParticipation: "Mass captured",
  timeStep: "Time step",
  notch: "Notches",
  idealisation: "Shells and beams",
  ties: "Bonded faces",
  bodyBalance: "Body balance",
  contact: "Contact",
  connectors: "Connectors",
  preload: "Preload",
  standard: "Company standard",
  increments: "Load steps",
  incrementSize: "Step size",
  curveRange: "Stress-strain data",
  rotation: "Rotation",
}

function checkLine(c: Check, s: ResultSummary): string {
  const v = c.value
  switch (c.id) {
    case "rigidBody":
      return c.status === "pass" ? "The supports hold the part" : "The part can move freely"
    case "equilibrium":
      return v === undefined || v < 0.01
        ? "Reactions balance the loads"
        : `Reactions balance within ${formatPercent(v)}`
    case "mesh":
      if (c.status === "fail") return "Inverted elements"
      return v === undefined || v < 0.01
        ? "Elements well shaped"
        : `${formatPercent(v)} poorly shaped elements`
    case "singularity": {
      const n = staticResultsOf(s)?.singularities.length ?? 0
      return n > 0
        ? `${plural(n, { one: "sharp edge", other: "sharp edges" })} left out`
        : "None found"
    }
    case "convergence":
      if (v === undefined)
        return c.status === "pass" ? "Peak stress converged" : "Peak stress did not converge"
      return c.status === "pass"
        ? `Peak moved ${formatPercent(v)} on refinement`
        : `Peak is approximate: moved ${formatPercent(v)} on refinement`
    case "meshIndependence":
      if (v === undefined)
        return c.status === "pass" ? "Independent of the mesh" : "No error band from three meshes"
      return `Within ${formatPercent(v)} of the mesh-independent value`
    case "solver":
      return c.status === "pass" ? "Finished without warnings" : "Finished with warnings"
    case "heatBalance":
      return v === undefined || v < 0.001
        ? "Heat in balances heat out"
        : `Heat balances within ${formatPercent(v)}`
    case "modesFound":
      return c.status === "pass" ? "Found every mode asked for" : "Found fewer modes than asked for"
    case "rigidModes":
      return c.status === "pass" ? "No rigid-body modes" : "Rigid-body modes skipped"
    case "massParticipation":
      return c.status === "pass"
        ? "The modes found move most of the mass"
        : "The modes found move less than 90% of the mass"
    // Declared ahead of the specs that fill them (docs/specs/*/00): the check's own sentence.
    case "modeShape":
    case "timeStep":
    case "notch":
    case "idealisation":
    case "ties":
    case "bodyBalance":
    case "contact":
    case "connectors":
    case "preload":
    case "standard":
      return personWords(c.message)
    case "increments":
      return c.status === "pass"
        ? "Every load step converged to the full load"
        : "The full load was not reached"
    case "incrementSize":
      return c.status === "pass"
        ? "Held with half the load step"
        : "Changed with half the load step"
    case "curveRange":
      return c.status === "pass"
        ? "Plastic strain within the curve's data"
        : "Plastic strain past the curve's data"
    case "rotation":
      return c.status === "pass" ? "Rotations small" : "Turns too far for a linear answer"
  }
}

/** The row text; the mesh row also carries the mesh itself, so it is never a line of its own. */
function checkText(c: Check, s: ResultSummary, line: string): string {
  // Singular spots explain themselves in their own section; other warnings say why here.
  const short =
    c.status === "pass" ||
    (c.id === "singularity" && (staticResultsOf(s)?.singularities.length ?? 0) > 0)
  const text = short ? line : tidyNumbers(personWords(c.message))
  if (c.id !== "mesh" || s.mesh.elements === 0) return text
  const elements = formatCount(s.mesh.elements)
  const size = formatNumber(s.mesh.size)
  return c.status === "pass"
    ? `${text}; ${elements} elements, ${size} mm`
    : `${text} The mesh has ${elements} elements of ${size} mm.`
}

/** One quality check as the verdict card and the report show it. */
export const reportCheck = (c: Check, s: ResultSummary): ReportCheck => {
  const line = checkLine(c, s)
  return { id: c.id, label: CHECK_LABEL[c.id], status: c.status, line, text: checkText(c, s, line) }
}

// ---------------------------------------------------------------------------------------------
// Results

const nonNull = <A>(a: A | null): A[] => (a === null ? [] : [a])

/** "a", "a and b", "a, b and c". */
const andList = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1] ?? ""}`

const lowerFirst = (s: string) => (s === "" ? s : `${s[0]?.toLowerCase()}${s.slice(1)}`)
const sentenceCase = (s: string) => (s === "" ? s : `${s[0]?.toUpperCase()}${s.slice(1)}`)

/** The quality word and the checks behind it: failed checks by name, warnings by their line. */
function trust(badge: Badge, checks: readonly ReportCheck[]): string {
  const failed = checks.filter((c) => c.status === "fail").map((c) => lowerFirst(c.label))
  const warned = checks.filter((c) => c.status === "warn").map((c) => lowerFirst(c.line))
  const reasons = [
    ...(failed.length === 0
      ? []
      : [`the ${andList(failed)} ${failed.length === 1 ? "check" : "checks"} failed`]),
    ...warned,
  ]
  return reasons.length === 0
    ? `${QUALITY_WORD[badge]}: every quality check passed.`
    : `${QUALITY_WORD[badge]}: ${reasons.join("; ")}.`
}

function results(input: ReportModelInput, s: ResultSummary): ReportResults {
  const checks = s.quality.checks.map((c) => reportCheck(c, s))
  return {
    verdict: {
      headline: splitHeadline(s.verdict.outcome, s.verdict.headline),
      detail: tidyNumbers(s.verdict.detail),
      quality: QUALITY_WORD[s.quality.badge],
      trust: trust(s.quality.badge, checks),
      badge: s.quality.badge,
      // What changed since the run before (the part, the setup, the toolchain) belongs with the
      // verdict it qualifies.
      notes: [
        ...s.verdict.notes.map(tidyNumbers),
        ...(s.diff === undefined ? [] : [diffLine(s.diff)]),
        ...nonNull(summaryRunChange(s)),
      ],
    },
    checks,
    toolchain: toolchainRows(s.run.toolchain).map((r) => `${r.label} ${r.value}`),
    toolchainRows: toolchainRows(s.run.toolchain).map((r) => ({
      label: sentenceCase(r.label),
      value: r.value,
    })),
    // The type's own numbers: one entry per analysis type (analysis-sections.ts).
    ...matchSummary(s, REPORT_SECTIONS)(input),
  }
}

// ---------------------------------------------------------------------------------------------
// Setup

/**
 * A file hash is printed only when it is one: 64 hex digits. The in-browser demo and fixtures name
 * their parts with stand-ins ("mock-4-0"), which mean nothing to a reader.
 */
export const isSha256 = (h: string): boolean => /^[0-9a-f]{64}$/i.test(h)

const gpaOrMpa = (mpa: number) =>
  mpa >= 1000
    ? `${formatNumber(convert("pressure", mpa, "MPa", "GPa"))} GPa`
    : `${formatNumber(mpa)} MPa`

const itemRow = (item: ReportSetupItem): ReportSetupRow => ({
  key: item.id,
  item: `${item.type}: ${item.name}`,
  details: item.description,
  facts: [],
  note: item.suppressed ? "Suppressed, so not in this solve." : null,
  hash: null,
  by: item.createdBy,
  suppressed: item.suppressed,
})

/** A material's row: its values and source; `index` keeps each body's row key unique. */
function materialRow(item: string, m: ReportMaterial | null, index = 0): ReportSetupRow {
  const key = index === 0 ? "material" : `material-${index + 1}`
  const base = { key, item, hash: null, suppressed: false }
  if (m === null) return { ...base, details: "None", facts: [], note: null, by: null }
  return {
    ...base,
    details: `${m.name}:`,
    facts: [
      `E ${gpaOrMpa(m.E)}`,
      `ν ${formatNumber(m.nu)}`,
      m.yield === null ? "yield unknown" : `yield ${gpaOrMpa(m.yield)}`,
      // The row reads as one sentence, so its last fact closes it before the source.
      `density ${formatNumber(convert("density", m.density, "t/mm^3", "g/cm^3"))} g/cm³.`,
    ],
    note: `Source: ${m.source.replace(/\.$/, "")}.`,
    by: m.createdBy,
  }
}

function setup(input: ReportModelInput): ReportSetupRow[] {
  const s = input.snapshot
  const m = s.material
  const row = (
    r: Omit<ReportSetupRow, "facts" | "note" | "hash" | "suppressed"> & Partial<ReportSetupRow>,
  ) => ({
    facts: [],
    note: null,
    hash: null,
    suppressed: false,
    ...r,
  })
  return [
    row({
      key: "geometry",
      item: "Geometry: STEP file",
      details: s.geometry?.file ?? "None",
      hash:
        s.geometry !== null && isSha256(s.geometry.sha256) ? `sha256 ${s.geometry.sha256}` : null,
      by: s.geometry?.createdBy ?? null,
    }),
    ...(s.bodyMaterials === undefined
      ? [materialRow("Material: linear elastic, isotropic", m)]
      : s.bodyMaterials.map((b, i) =>
          materialRow(`Material of ${b.body}: linear elastic, isotropic`, b.material, i),
        )),
    ...s.supports.map(itemRow),
    ...s.loads.map(itemRow),
    row({
      key: "criteria",
      item: "Study settings: pass/fail criteria",
      details: "",
      facts: [
        s.settings.targetSafetyFactor === null
          ? "No target safety factor"
          : `Target safety factor ${formatNumber(s.settings.targetSafetyFactor)}`,
        s.settings.maxDisplacement === null
          ? "no displacement limit"
          : `displacement limit ${formatNumber(s.settings.maxDisplacement)} mm`,
      ],
      by: s.settings.createdBy,
    }),
  ]
}

/** The mesh as solved: its size, counts, element type and quality, then its local refinements. */
function mesh(input: ReportModelInput): ReportSetupRow[] {
  const s = input.snapshot
  const summary = input.summary
  const meshed = summary !== null && summary.mesh.elements > 0 ? summary : null
  const quality = summary?.quality.checks.find((c) => c.id === "mesh")
  return [
    {
      key: "mesh",
      item:
        summary === null
          ? "Mesh: quadratic tetrahedra"
          : `Mesh: quadratic tetrahedra (${summary.run.toolchain.elementType})`,
      details: meshed === null ? s.mesh.description : `${s.mesh.description}:`,
      facts:
        meshed === null
          ? []
          : [
              `${formatCount(meshed.mesh.nodes)} nodes`,
              `${formatCount(meshed.mesh.elements)} elements`,
              `${formatNumber(meshed.mesh.size)} mm typical size.`,
            ],
      note:
        summary === null || quality === undefined
          ? null
          : `Quality: ${lowerFirst(reportCheck(quality, summary).line)}.`,
      hash: null,
      by: s.mesh.createdBy,
      suppressed: false,
    },
    ...s.mesh.refinements.map(itemRow),
  ]
}

// ---------------------------------------------------------------------------------------------
// History

export const HISTORY_LIMIT = 10

/** The full date for the first change of a day, then the time alone: the date is not repeated. */
const time = (iso: string, previous: string | undefined) =>
  previous !== undefined && isSameDay(previous, iso) ? formatClockTime(iso) : formatDateTime(iso)

const sameAuthor = (a: Author | undefined, b: Author) => a?.kind === b.kind && a.name === b.name

function history(input: ReportModelInput): ReportDocument["history"] {
  const entries = input.snapshot.history
  const shown = entries.slice(-HISTORY_LIMIT)
  const hidden = entries.length - shown.length
  return {
    rows: shown.map((h, i) => ({
      time: time(h.at, shown[i - 1]?.at),
      author: sameAuthor(shown[i - 1]?.author, h.author) ? null : h.author,
      text: h.text,
    })),
    earlier:
      hidden > 0 ? `The ${formatCount(hidden)} earlier changes are in the study file.` : null,
  }
}

// ---------------------------------------------------------------------------------------------
// Review notes

function notes(input: ReportModelInput): readonly ReportNote[] {
  return input.notes
    .filter((n) => n.state.status === "open")
    .map((n) => ({
      id: n.id,
      where: anchorWords(n.anchor),
      text: n.text,
      by: n.author,
      time: formatDateTime(n.at),
      replies: n.replies.map((r) => ({ author: r.author, text: r.text })),
    }))
}

// ---------------------------------------------------------------------------------------------
// Images

const CAPTIONS: Record<(typeof KNOWN_IMAGES)[number], string> = {
  vonMises: "von Mises stress, N/mm² (MPa), on the undeformed shape.",
  displacement: "Resultant displacement (mm), on the undeformed shape.",
  safetyFactor: "Factor of safety.",
  setup: "Setup: fixtures in green, external loads in magenta, as the legend names them.",
}

/** Where each contour's extreme is, in words, closing its caption; nothing when there is none. */
function peakWords(key: string, summary: ResultSummary | null): string | null {
  const s = summary === null ? null : staticResultsOf(summary)
  if (s === null) return null
  const { vonMises: vm, displacement: d, safetyFactor: sf, governing } = s.peaks
  switch (key) {
    case "vonMises":
      return vm.value === null || governing === null
        ? null
        : `Peak ${formatNumber(vm.value)} MPa at ${governing.region}.`
    case "displacement":
      return d.value === null ? null : `Largest ${formatNumber(d.value, 3)} mm at ${d.region}.`
    case "safetyFactor":
      return sf.min === null || governing === null
        ? null
        : `Lowest ${formatFactor(sf.min)} at ${governing.region}.`
    default:
      return null
  }
}

const RESULT_IMAGES = new Set(["vonMises", "displacement", "safetyFactor"])

/**
 * The headline contour (von Mises) on the first page, the setup picture in the setup, then the
 * other results in the known order and by key. Numbered in that, the reading, order.
 */
function images(input: ReportModelInput): ReportDocument["images"] {
  const all = input.images
  const refused = input.summary?.status === "refused"
  const present = (k: string) => all[k] !== undefined && !(refused && RESULT_IMAGES.has(k))
  const others = Object.keys(all)
    .filter((k) => !(KNOWN_IMAGES as readonly string[]).includes(k))
    .toSorted()
  const order = [
    ...(present("vonMises") ? ["vonMises"] : []),
    ...(present("setup") ? ["setup"] : []),
    ...["displacement", "safetyFactor", ...others].filter(present),
  ]
  const figures = order.flatMap((key, i): ReportFigure[] => {
    const bytes = all[key]
    const base = (CAPTIONS as Record<string, string>)[key] ?? key
    const peak = peakWords(key, input.summary)
    const caption = peak === null ? base : `${base} ${peak}`
    return bytes ? [{ key, number: i + 1, caption, bytes }] : []
  })
  return {
    hero: figures.find((f) => f.key === "vonMises") ?? null,
    setup: figures.find((f) => f.key === "setup") ?? null,
    results: figures.filter((f) => f.key !== "vonMises" && f.key !== "setup"),
  }
}

/** Everyone who set up the study, people first: "Maya Chen (person) and Claude (agent)". */
function setUpBy(input: ReportModelInput, rows: readonly ReportSetupRow[]): string {
  const authors = [
    ...rows.flatMap((r) => (r.by === null ? [] : [r.by])),
    ...input.snapshot.history.map((h) => h.author),
  ]
  const seen = new Map<string, Author>()
  for (const a of authors) seen.set(`${a.kind}:${a.name}`, a)
  const named = [...seen.values()].toSorted((a, b) => Number(isPerson(b)) - Number(isPerson(a)))
  return named.length === 0
    ? "Not recorded"
    : andList(named.map((a) => `${a.name} (${isPerson(a) ? "person" : a.kind})`))
}

const field = (label: string, value: string, code = false): ReportField => ({ label, value, code })

/** The document block: what a reviewer files the report under, fingerprints last. */
function documentBlock(
  input: ReportModelInput,
  r: ReportResults | null,
  rows: readonly ReportSetupRow[],
): ReportField[] {
  const s = input.snapshot
  const company = input.company
  const judged = input.summary?.standards
  return [
    ...(company === null || company.company === null ? [] : [field("Company", company.company)]),
    ...(company === null || company.documentPrefix === null
      ? []
      : [field("Document number", documentNumber(company.documentPrefix, input))]),
    field("Part", s.geometry === null ? s.partName : `${s.partName}, from ${s.geometry.file}`),
    field("Study", s.studyName),
    ...(r === null ? [] : [field("Analysis", r.analysis), field("Units", r.units)]),
    field("Material", s.material?.name ?? "None assigned"),
    field("Set up by", setUpBy(input, rows)),
    field("Report date", formatDateTime(input.generatedAt)),
    ...(s.file === null ? [] : [field("Software", `Loadpath ${s.file.loadpathVersion}`)]),
    ...(s.geometry !== null && isSha256(s.geometry.sha256)
      ? [field(LABELS.partFile, s.geometry.sha256, true)]
      : []),
    ...(judged?.state === "applied" ? [field(LABELS.standards, standardsTitle(judged.stamp))] : []),
    ...(s.file === null ? [] : [field(LABELS.studyFile, s.file.studyFileSha256, true)]),
    ...(judged?.state === "applied"
      ? [field("Standards file sha256", judged.stamp.fingerprint, true)]
      : []),
    ...(company?.checkedBy === true ? [field("Checked by", SIGNATURE)] : []),
  ]
}

/** A line to sign by hand, in every format. */
export const SIGNATURE = "________________________  Date ____________"

/** "NB-FEA-20261209-3fa2c1": the prefix, the report's date and the study file's fingerprint. */
const documentNumber = (prefix: string, input: ReportModelInput): string => {
  const day = input.generatedAt.slice(0, 10).replaceAll("-", "")
  const sha = input.snapshot.file?.studyFileSha256.slice(0, 6)
  return `${prefix}${day}${sha === undefined ? "" : `-${sha}`}`
}

/** The standards section, from the summary's own record of them. */
const standardsOf = (input: ReportModelInput): ReportStandards | null => {
  const judged = input.summary?.standards
  if (judged === undefined) return null
  if (judged.state === "error") return { sentence: `${judged.message}`, deviations: [] }
  const file = input.company === null ? "" : `${input.company.file}, `
  return {
    sentence: `Judged against ${standardsTitle(judged.stamp)} (${file}sha256 ${judged.stamp.fingerprint.slice(0, 12)}).`,
    deviations: judged.deviations,
  }
}

// ---------------------------------------------------------------------------------------------

export function reportModel(input: ReportModelInput): ReportDocument {
  const s = input.snapshot
  const r = input.summary === null ? null : results(input, input.summary)
  const setupRows = setup(input)
  const meshRows = mesh(input)
  return {
    header: {
      title: s.studyName,
      part: s.partName,
      // Each name once: a part whose file has no extension is named by its file.
      sub: [...new Set([s.partName, s.geometry?.file, s.material?.name].filter(Boolean))].join(
        " · ",
      ),
      generatedAt: input.generatedAt,
      generated: formatDateTime(input.generatedAt),
      analysis: r?.analysis ?? null,
    },
    document: documentBlock(input, r, [...setupRows, ...meshRows]),
    results: r,
    setup: setupRows,
    mesh: meshRows,
    warnings: s.flagged,
    notes: notes(input),
    history: history(input),
    images: images(input),
    footer: s.file,
    standards: standardsOf(input),
  }
}

// ---------------------------------------------------------------------------------------------
// Text every format prints the same way

/** The headline as one sentence: its verb (styled apart in rich formats) and the rest. */
export const headlineText = (h: HeadlineParts): string => `${h.word ?? ""}${h.rest}`

/**
 * "Weakest at the inside corner. Trusted with caveats: 1 sharp edge left out.": the detail closed
 * by the quality word and why.
 */
export const verdictDetail = (v: ReportVerdict): string =>
  v.detail === "" ? v.trust : `${v.detail} ${v.trust}`

/** "Figure 2. Setup: …": a figure's number and caption, as every format prints it. */
export const figureCaption = (f: ReportFigure): string => `Figure ${f.number}. ${f.caption}`

/** A setup row's details column as one line: lead, facts, note, hash. */
export const setupDetails = (r: ReportSetupRow): string =>
  [r.details, r.facts.join(" · "), r.note, r.hash].filter((s) => s !== null && s !== "").join(" ")
