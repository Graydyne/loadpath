import {
  type Author,
  type ResultSummary,
  formatColumn,
  formatCount,
  formatFactor,
  formatGrowth,
  formatNumber,
  formatPercent,
  plural,
  tidyNumbers,
} from "@loadpath/contracts"
import { type HeadlineParts, splitHeadline } from "@loadpath/study"
import { KNOWN_IMAGES, type ReportModelInput, type ReportSetupItem } from "./input"

/*
 * The report as plain typed data: every sentence and number already written. The exported HTML
 * (`toHtml`) and the app's report page both render this, so they cannot say different things.
 */

type Check = ResultSummary["quality"]["checks"][number]
type Badge = ResultSummary["quality"]["badge"]
type Vec3 = readonly [number, number, number]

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
  /** "2026-12-02 14:10" for a day's first change, then "14:13" (UTC). */
  readonly time: string
  /** Null when the row above has the same author. */
  readonly author: Author | null
  readonly text: string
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
}

export interface ReportDocument {
  readonly header: {
    readonly title: string
    readonly part: string
    /** "L-bracket · l-bracket.step · Aluminium 6061-T6". */
    readonly sub: string
    readonly generatedAt: string
  }
  /** Null before the study has been run. */
  readonly results: ReportResults | null
  readonly setup: readonly ReportSetupRow[]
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

export const QUALITY_WORD: { readonly [K in Badge]: string } = {
  green: "Trusted",
  amber: "Trusted with caveats",
  red: "Not trusted",
}

const sentenceCase = (s: string) => (s === "" ? s : `${s[0]?.toUpperCase()}${s.slice(1)}`)

// ---------------------------------------------------------------------------------------------
// Checks

const CHECK_LABEL: { readonly [K in Check["id"]]: string } = {
  rigidBody: "Supports",
  equilibrium: "Equilibrium",
  mesh: "Mesh quality",
  singularity: "Singularities",
  convergence: "Convergence",
  solver: "Solver",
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
    case "singularity":
      return s.singularities.length > 0
        ? `${plural(s.singularities.length, { one: "sharp edge", other: "sharp edges" })} left out`
        : "None found"
    case "convergence":
      if (v === undefined)
        return c.status === "pass" ? "Peak stress converged" : "Peak stress did not converge"
      return c.status === "pass"
        ? `Peak moved ${formatPercent(v)} on refinement`
        : `Peak is approximate: moved ${formatPercent(v)} on refinement`
    case "solver":
      return c.status === "pass" ? "Finished without warnings" : "Finished with warnings"
  }
}

/** The row text; the mesh row also carries the mesh itself, so it is never a line of its own. */
function checkText(c: Check, s: ResultSummary, line: string): string {
  // Singular spots explain themselves in their own section; other warnings say why here.
  const short = c.status === "pass" || (c.id === "singularity" && s.singularities.length > 0)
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

function keyResults(input: ReportModelInput, s: ResultSummary): readonly ReportKeyResult[] {
  const { vonMises: vm, displacement: disp, safetyFactor: sf } = s.peaks
  const yieldStress = input.snapshot.material?.yield ?? null
  const limit = input.snapshot.settings.maxDisplacement
  const stress =
    vm.value === null
      ? "None: every hot spot is a singularity, so there is no trusted peak."
      : `${formatNumber(vm.value)} MPa${yieldStress === null ? "" : ` of ${formatNumber(yieldStress)} MPa yield`}, at ${vm.region}.${vm.trusted ? "" : " Approximate: it did not converge on refinement."}`
  const safety =
    sf.min === null
      ? `None: ${yieldStress === null ? "the material has no yield strength" : "there is no trusted stress"}.`
      : `${formatFactor(sf.min)}${sf.target === null ? ", no target set" : ` against a target of ${formatNumber(sf.target)}`}${sf.at.every((x, i) => x === vm.at[i]) ? ", where the stress peaks" : ""}.`
  const displacement =
    disp.value === null
      ? "None."
      : `${formatNumber(disp.value, 3)} mm${limit === null ? "" : ` of a ${formatNumber(limit, 3)} mm limit`}, at ${disp.region}.`
  return [
    { quantity: "Maximum von Mises stress", line: stress },
    { quantity: "Minimum factor of safety", line: safety },
    { quantity: "Maximum displacement", line: displacement },
  ]
}

const withMagnitude = (v: Vec3) => [v[0], v[1], v[2], Math.hypot(v[0], v[1], v[2])] as const

function reactions(input: ReportModelInput, s: ResultSummary): ReportReactions {
  const sum = s.reactions.reduce<Vec3>(
    (a, r) => [a[0] + r.force[0], a[1] + r.force[1], a[2] + r.force[2]],
    [0, 0, 0],
  )
  const f = formatColumn(
    [...s.reactions.map((r) => r.force), sum, s.appliedTotal].flatMap(withMagnitude),
  )
  const cells = (v: Vec3): ForceCells => {
    const [x, y, z, m] = withMagnitude(v)
    return [f(x), f(y), f(z), f(m)]
  }
  // A fixture reads as the tree calls it ("Fixed-1"), else as the summary names it.
  const name = (r: ResultSummary["reactions"][number]) =>
    input.snapshot.supports.find((x) => x.id === r.itemId)?.name ?? r.name
  return {
    rows: s.reactions.map((r) => ({ name: name(r), cells: cells(r.force) })),
    sum: cells(sum),
    applied: cells(s.appliedTotal),
  }
}

function results(input: ReportModelInput, s: ResultSummary): ReportResults {
  const refused = s.status === "refused"
  return {
    verdict: {
      headline: splitHeadline(s.verdict.outcome, s.verdict.headline),
      detail: tidyNumbers(s.verdict.detail),
      quality: QUALITY_WORD[s.quality.badge],
      badge: s.quality.badge,
      notes: s.verdict.notes.map(tidyNumbers),
    },
    checks: s.quality.checks.map((c) => reportCheck(c, s)),
    keyResults: refused ? "refused" : keyResults(input, s),
    reactions: refused ? null : reactions(input, s),
    singularities: refused
      ? null
      : s.singularities.map((x) => ({
          place: sentenceCase(x.region),
          text: `stress grew ${formatGrowth(x.growthPct)} on refinement, so it is left out of the peak stress and safety factor. ${tidyNumbers(x.why)} ${tidyNumbers(x.advice)}`,
        })),
  }
}

// ---------------------------------------------------------------------------------------------
// Setup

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
  const row = (r: Omit<ReportSetupRow, "facts" | "note" | "hash" | "suppressed"> & Partial<ReportSetupRow>) => ({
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
      hash: s.geometry === null ? null : `sha256 ${s.geometry.sha256}`,
      by: s.geometry?.createdBy ?? null,
    }),
    m === null
      ? row({ key: "material", item: "Material: linear elastic, isotropic", details: "None", by: null })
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
  ]
}

// ---------------------------------------------------------------------------------------------
// History

export const HISTORY_LIMIT = 10

/** "2026-12-02 14:10" for the first change of a day, then "14:13": the date is not repeated. */
const time = (iso: string, previous: string | undefined) => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const stamp = d.toISOString().slice(0, 16).replace("T", " ")
  const day = stamp.slice(0, 10)
  return previous !== undefined && new Date(previous).toISOString().startsWith(day)
    ? stamp.slice(11)
    : stamp
}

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
    earlier: hidden > 0 ? `The ${formatCount(hidden)} earlier changes are in the study file.` : null,
  }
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
      sub: [s.partName, s.geometry?.file, s.material?.name].filter(Boolean).join(" · "),
      generatedAt: input.generatedAt,
    },
    results: input.summary === null ? null : results(input, input.summary),
    setup: setup(input),
    history: history(input),
    images: images(input),
    footer: s.file,
  }
}
