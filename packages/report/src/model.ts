import {
  type Author,
  type ResultSummary,
  anchorWords,
  matchSummary,
  staticResultsOf,
  formatClockTime,
  formatCount,
  formatDateTime,
  formatNumber,
  formatPercent,
  isSameDay,
  plural,
  summaryRunChange,
  tidyNumbers,
  toolchainRows,
} from "@loadpath/contracts"
import { type HeadlineParts, splitHeadline } from "@loadpath/study"
import { REPORT_SECTIONS } from "./analysis-sections"
import { KNOWN_IMAGES, type ReportModelInput, type ReportSetupItem } from "./input"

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
  /** "The sharp edge by hole2". */
  readonly place: string
  /** "stress grew +38% on refinement, so it is left out …". */
  readonly text: string
}

/** A mesh study in the report: what it found, then its meshes as a table. */
export interface ReportMeshStudy {
  readonly sentence: string
  readonly columns: readonly string[]
  readonly rows: readonly (readonly string[])[]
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
  }
  /** Null before the study has been run. */
  readonly results: ReportResults | null
  readonly setup: readonly ReportSetupRow[]
  /** Open review notes, oldest first; empty when there are none (no section). */
  readonly notes: readonly ReportNote[]
  readonly history: {
    readonly rows: readonly ReportHistoryRow[]
    /** "The 14 earlier changes are in the study file.", or null when every change is shown. */
    readonly earlier: string | null
  }
  readonly images: { readonly hero: ReportFigure | null; readonly rest: readonly ReportFigure[] }
  readonly footer: { readonly loadpathVersion: string; readonly studyFileSha256: string } | null
}

export const REFUSED_RESULTS =
  "No numbers are reported for this run because the quality checks above failed. Fix the problems they name and run the study again."

export const NO_SINGULARITIES =
  "None found. Peak stresses did not keep rising when the mesh was refined locally."

export const DISCLAIMER =
  "Loadpath supports engineering judgment; it does not certify compliance with any code or standard. Results assume linear static behaviour: small displacements and linear elastic material."

/** Headings, table headers and fixed row names: the same words in every format. */
export const LABELS = {
  analysis: "Linear static analysis",
  checks: "Quality checks",
  keyResults: "Key results",
  reactions: "Reaction forces (N)",
  reactionColumns: ["Fixture", "Fx", "Fy", "Fz", "Resultant"],
  sumOfReactions: "Sum of reactions",
  appliedLoads: "Applied loads",
  setup: "Setup",
  setupColumns: ["Item", "Details", "Set up by"],
  /** "Set up by" for settings nobody changed. */
  defaultAuthor: "Default",
  singularities: "Stress singularities",
  meshStudy: "Mesh independence",
  toolchain: "Toolchain",
  history: "Change history",
  historyColumns: ["Time", "By", "Change"],
  notes: "Review notes",
  notesColumns: ["Where", "Note", "By"],
} as const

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
      return c.message
  }
}

/** The row text; the mesh row also carries the mesh itself, so it is never a line of its own. */
function checkText(c: Check, s: ResultSummary, line: string): string {
  // Singular spots explain themselves in their own section; other warnings say why here.
  const short =
    c.status === "pass" ||
    (c.id === "singularity" && (staticResultsOf(s)?.singularities.length ?? 0) > 0)
  const text = short ? line : tidyNumbers(c.message)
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

function results(input: ReportModelInput, s: ResultSummary): ReportResults {
  return {
    verdict: {
      headline: splitHeadline(s.verdict.outcome, s.verdict.headline),
      detail: tidyNumbers(s.verdict.detail),
      quality: QUALITY_WORD[s.quality.badge],
      badge: s.quality.badge,
      // What changed since the last run's toolchain belongs with the verdict it qualifies.
      notes: [...s.verdict.notes.map(tidyNumbers), ...nonNull(summaryRunChange(s))],
    },
    checks: s.quality.checks.map((c) => reportCheck(c, s)),
    toolchain: toolchainRows(s.run.toolchain).map((r) => `${r.label} ${r.value}`),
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
  mpa >= 1000 ? `${formatNumber(mpa / 1000)} GPa` : `${formatNumber(mpa)} MPa`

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

function setup(input: ReportModelInput): ReportSetupRow[] {
  const s = input.snapshot
  const m = s.material
  const mesh = input.summary?.mesh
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
    m === null
      ? row({
          key: "material",
          item: "Material: linear elastic, isotropic",
          details: "None",
          by: null,
        })
      : row({
          key: "material",
          item: "Material: linear elastic, isotropic",
          details: `${m.name}:`,
          facts: [
            `E ${gpaOrMpa(m.E)}`,
            `ν ${formatNumber(m.nu)}`,
            m.yield === null ? "yield unknown" : `yield ${gpaOrMpa(m.yield)}`,
            // The row reads as one sentence, so its last fact closes it before the source.
            `density ${formatNumber(m.density * 1e9)} g/cm³.`,
          ],
          note: `Source: ${m.source.replace(/\.$/, "")}.`,
          by: m.createdBy,
        }),
    ...s.supports.map(itemRow),
    ...s.loads.map(itemRow),
    row({
      key: "mesh",
      item: "Mesh: quadratic tetrahedra",
      details: mesh && mesh.elements > 0 ? `${s.mesh.description}:` : s.mesh.description,
      facts:
        mesh && mesh.elements > 0
          ? [
              `${formatCount(mesh.nodes)} nodes`,
              `${formatCount(mesh.elements)} elements`,
              `${formatNumber(mesh.size)} mm typical size`,
            ]
          : [],
      by: s.mesh.createdBy,
    }),
    ...s.mesh.refinements.map(itemRow),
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
    ...s.flagged.map((message, i) =>
      row({ key: `flagged-${i + 1}`, item: "Flagged as implausible", details: message, by: null }),
    ),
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
  setup: "Setup: fixtures in green, external loads in magenta.",
}

const RESULT_IMAGES = new Set(["vonMises", "displacement", "safetyFactor"])

/** The headline contour (von Mises) first; the rest in the known order, then by key. */
function images(input: ReportModelInput): ReportDocument["images"] {
  const all = input.images
  const refused = input.summary?.status === "refused"
  const figures = [
    ...KNOWN_IMAGES.filter((k) => all[k] !== undefined),
    ...Object.keys(all)
      .filter((k) => !(KNOWN_IMAGES as readonly string[]).includes(k))
      .toSorted(),
  ]
    .filter((k) => !(refused && RESULT_IMAGES.has(k)))
    .flatMap((key) => {
      const bytes = all[key]
      const caption = (CAPTIONS as Record<string, string>)[key] ?? key
      return bytes ? [{ key, caption, bytes }] : []
    })
  return {
    hero: figures.find((f) => f.key === "vonMises") ?? null,
    rest: figures.filter((f) => f.key !== "vonMises"),
  }
}

// ---------------------------------------------------------------------------------------------

export function reportModel(input: ReportModelInput): ReportDocument {
  const s = input.snapshot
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
    },
    results: input.summary === null ? null : results(input, input.summary),
    setup: setup(input),
    notes: notes(input),
    history: history(input),
    images: images(input),
    footer: s.file,
  }
}

// ---------------------------------------------------------------------------------------------
// Text every format prints the same way

/** The headline as one sentence: its verb (styled apart in rich formats) and the rest. */
export const headlineText = (h: HeadlineParts): string => `${h.word ?? ""}${h.rest}`

/** "Holds within limits. Trusted with caveats.": the detail closed by the quality word. */
export const verdictDetail = (v: ReportVerdict): string => `${v.detail} ${v.quality}.`

/** A setup row's details column as one line: lead, facts, note, hash. */
export const setupDetails = (r: ReportSetupRow): string =>
  [r.details, r.facts.join(" · "), r.note, r.hash].filter((s) => s !== null && s !== "").join(" ")

/** The closing fingerprint, left and right. */
export const footerParts = (f: NonNullable<ReportDocument["footer"]>): readonly [string, string] =>
  [`Loadpath ${f.loadpathVersion}`, `Study file sha256 ${f.studyFileSha256}`] as const
