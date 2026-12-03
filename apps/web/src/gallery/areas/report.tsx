import {
  ReportDocument,
  ReportToolbar,
  type ReportToolbarProps,
} from "../../components/report/ReportPage"
import type { GalleryEntry } from "../types"
import {
  type Author,
  type ResultSummary,
  type StudySnapshot,
  StudySnapshotSchema,
} from "@loadpath/contracts"
import { Schema } from "effect"

/*
 * Report states for the /states gallery (entries below) and test/report-page.test.ts and the report tests: one solved L-bracket study, varied
 * one fact at a time (verdict outcome, quality, staleness, table sizes).
 */

const MAYA: Author = { kind: "human", name: "Maya Chen" }
const CLAUDE: Author = { kind: "agent", name: "Claude" }
const CODEX: Author = { kind: "agent", name: "Codex" }

type Summary = ResultSummary
type Check = Summary["quality"]["checks"][number]
type Snapshot = StudySnapshot
type Item = (typeof StudySnapshotSchema.Encoded)["items"][number]
type HistoryRow = Snapshot["history"][number]

const PASS_CHECKS: readonly Check[] = [
  {
    id: "rigidBody",
    status: "pass",
    message: "The supports hold the part: no free rigid-body motion.",
  },
  {
    id: "equilibrium",
    status: "pass",
    message: "Reactions balance the applied loads within 0.0001% (limit 0.1%).",
    value: 0.0001,
  },
  {
    id: "mesh",
    status: "pass",
    message: "26001 elements, 0.0001% poorly shaped (limit 1%), minimum quality 0.31.",
    value: 0.0001,
  },
  { id: "singularity", status: "pass", message: "No stress singularities found." },
  {
    id: "convergence",
    status: "pass",
    message:
      "Converged: the trusted peak stress changed 1.2% when the mesh around the hot spots was halved (limit 5%).",
    value: 1.2,
  },
  { id: "solver", status: "pass", message: "CalculiX finished without warnings." },
]

const SPOTS: Summary["singularities"] = [
  {
    at: [30, 34, 8],
    region: "the edge of hole2 on the underside of the base",
    growthPct: 38.4,
    why: "A sharp inside corner has no finite peak stress; the real value depends on the corner radius.",
    advice: "Add a fillet of at least 2 mm radius to the corner and run again.",
  },
  {
    at: [4, 20, 8],
    region: "the inside corner between the base and the upright",
    growthPct: 21.7,
    why: "A perfectly rigid support concentrates stress at its edge that a real fastener would not.",
    advice:
      "Model the fastener with a pinned support, or read the stress a short distance from the edge.",
  },
]

/** `n` fixtures sharing the 500 N load unevenly; the components balance the applied load. */
const reactions = (n: number): Summary["reactions"] => {
  // Paired offsets (+d, −d) cancel, so the sums stay 0, 0, 500 (an odd count leaves one at 0).
  const offset = (i: number, d: number) =>
    i === n - 1 && n % 2 === 1 ? 0 : (i % 2 === 0 ? d : -d) * (1 + Math.floor(i / 2) * 0.3)
  return Array.from({ length: n }, (_, i) => {
    const fz = 500 / n + offset(i, 4.2)
    const fx = i === 0 && n === 1 ? 3e-9 : offset(i, 1.37)
    const fy = offset(i, -0.6)
    return {
      itemId: `support-${i + 1}`,
      name: `Fixed-${i + 1}`,
      force: [fx, fy, fz] as const,
      magnitude: Math.hypot(fx, fy, fz),
    }
  })
}

const baseSummary: Summary = {
  status: "ok",
  verdict: {
    outcome: "holds",
    headline:
      "Holds: safety factor 5.41 against a target of 2, and displacement 0.119 mm within a 0.5 mm limit.",
    detail: "Weakest at the inside face of hole3: von Mises 51.0 MPa against yield 276 MPa.",
    pass: true,
    notes: [],
  },
  quality: { badge: "green", checks: PASS_CHECKS },
  peaks: {
    vonMises: {
      value: 51.0312,
      unit: "MPa",
      at: [12, 20, 8],
      region: "the inside face of hole3",
      trusted: true,
      min: { value: 0.012, at: [60, 4, 2], region: "the far end of the base" },
    },
    displacement: {
      value: 0.118765,
      unit: "mm",
      at: [4, 20, 60],
      region: "the top of the upright",
      min: { value: 0, at: [0, 0, 0], region: "the bolt holes" },
    },
    safetyFactor: { min: 5.4123, target: 2, at: [12, 20, 8] },
  },
  reactions: reactions(1),
  appliedTotal: [0, 0, -500],
  mesh: { nodes: 40213, elements: 26001, size: 1.95 },
  singularities: [],
  units: { length: "mm", force: "N", stress: "MPa" },
}

const item = (
  id: string,
  kind: Item["kind"],
  label: string,
  sentence: string,
  createdBy: Author,
  command: Item["command"],
): Item => ({
  id,
  kind,
  type: "",
  name: null,
  label,
  sentence,
  suppressed: false,
  createdBy,
  faces: ["f1"],
  status: "ok",
  command,
})

const ITEMS: readonly Item[] = [
  item("support-1", "support", "Fixed-1", "Fixed on holes.mount[*]", CLAUDE, {
    cmd: "support.add",
    kind: "fixed",
    target: "holes.mount[*]",
  }),
  item("load-1", "load", "Force-1", "Force 500 N on face.top, −Z", MAYA, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "-Z",
  }),
]

const SENTENCES: readonly [Author, string, HistoryRow["cmd"]][] = [
  [MAYA, "Imported l-bracket.step", { cmd: "geometry.import", path: "l-bracket.step" }],
  [MAYA, "Assigned Aluminium 6061-T6", { cmd: "material.assign", material: "al-6061-t6" }],
  [
    CLAUDE,
    "Named holes.mount: hole1, hole2",
    { cmd: "selection.name", name: "holes.mount", target: "hole1" },
  ],
  [
    CLAUDE,
    "Added Fixed-1 on holes.mount[*]",
    { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  ],
  [
    MAYA,
    "Added Force-1: 500 N on face.top, −Z",
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  ],
  [
    MAYA,
    "Set the target safety factor to 2 and the displacement limit to 0.5 mm",
    { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "0.5 mm" },
  ],
]

const historyRow = (i: number, [author, text, cmd]: (typeof SENTENCES)[number]): HistoryRow => ({
  id: `h-${i + 1}`,
  at: new Date(Date.UTC(2026, 11, 3, 11, 5 + i * 2)).toISOString(),
  author,
  sentence: `${author.name} (${author.kind}): ${text}`,
  cmd,
})

const LONG_HISTORY: readonly (typeof SENTENCES)[number][] = Array.from({ length: 26 }, (_, i) => {
  const author = [MAYA, CLAUDE, CLAUDE, CODEX, MAYA][i % 5] ?? MAYA
  const value = 500 + i * 25
  return [
    author,
    `Updated Force-1: ${value - 25} N → ${value} N`,
    { cmd: "load.add", kind: "force", target: "face.top", value: `${value} N`, direction: "-Z" },
  ]
})

const baseSnapshot: Snapshot = Schema.decodeUnknownSync(StudySnapshotSchema)({
  version: 12,
  name: "Bracket static",
  file: null,
  geometry: { status: "detached", path: "/Users/maya/parts/l-bracket.step" },
  selections: [],
  material: {
    id: "al-6061-t6",
    name: "Aluminium 6061-T6",
    E: 68900,
    nu: 0.33,
    density: 2.7e-9,
    yield: 276,
    printed: false,
    createdBy: MAYA,
  },
  items: ITEMS,
  mesh: { size: "auto", lastGlobalSize: 1.95 },
  criteria: { targetSafetyFactor: 2, maxDisplacement: { value: 0.5, text: "0.5 mm" } },
  problems: [],
  history: SENTENCES.map((s, i) => historyRow(i, s)),
  canUndo: true,
  canRedo: false,
  run: { state: "idle" },
  results: {
    stale: false,
    staleReason: null,
    finishedAt: "2026-12-03T11:20:00.000Z",
    summary: baseSummary,
    skin: null,
    fields: null,
  },
  sweepLimit: 12,
  nextLabels: {
    support: { fixed: "Fixed-1", sliding: "Roller/Slider-1", pinned: "Fixed-1" },
    load: {
      force: "Force-1",
      pressure: "Pressure-1",
      gravity: "Gravity-1",
      bearing: "Bearing-1",
      remote: "Remote-1",
    },
    refine: "Mesh Control-1",
  },
  agents: { paused: false, connected: [] },
} satisfies typeof StudySnapshotSchema.Encoded)

type SummaryChange = Partial<Omit<Summary, "verdict">> & {
  readonly verdict?: Partial<Summary["verdict"]>
  readonly sf?: number | null
  readonly displacement?: number
}

const withSummary = (change: SummaryChange, snap: Snapshot = baseSnapshot): Snapshot => {
  const results = snap.results ?? baseSnapshot.results
  if (results === null) return snap
  const s = results.summary
  const { verdict, sf, displacement, ...rest } = change
  const peaks = rest.peaks ?? s.peaks
  const summary: Summary = {
    ...s,
    ...rest,
    verdict: { ...s.verdict, ...verdict },
    peaks: {
      ...peaks,
      safetyFactor: {
        ...peaks.safetyFactor,
        min: sf === undefined ? peaks.safetyFactor.min : sf,
      },
      displacement: { ...peaks.displacement, value: displacement ?? peaks.displacement.value },
    },
  }
  return { ...snap, results: { ...results, summary } }
}

const stale = (reason: string): Snapshot => ({
  ...baseSnapshot,
  results: baseSnapshot.results && { ...baseSnapshot.results, stale: true, staleReason: reason },
})

const failsBoth = withSummary({
  verdict: {
    outcome: "fails",
    pass: false,
    headline:
      "Fails: displacement 0.74 mm against a 0.5 mm limit, and safety factor 1.36 against a target of 2.",
  },
  sf: 1.3612,
  displacement: 0.7412,
})

const REFUSED_PEAKS: Summary["peaks"] = {
  vonMises: { value: null, unit: "MPa", at: [0, 0, 0], region: "", trusted: false, min: null },
  displacement: { value: null, unit: "mm", at: [0, 0, 0], region: "", min: null },
  safetyFactor: { min: null, target: 2, at: [0, 0, 0] },
}

const SOLVER_WARN: Check = {
  id: "solver",
  status: "warn",
  message:
    "Trusted with caveats: CalculiX warned that the load on face.top acts on 3 nodes with zero area; and that 12 elements have a Jacobian below 0.000123456.",
  value: 2,
}

/** Every report state the gallery shows, by name. */
export const REPORT_STATES = {
  pass: baseSnapshot,
  "fail-sf": withSummary({
    verdict: {
      outcome: "fails",
      pass: false,
      headline: "Fails: safety factor 1.36 against a target of 2.",
    },
    sf: 1.3612,
  }),
  "fail-displacement": withSummary({
    verdict: {
      outcome: "fails",
      pass: false,
      headline: "Fails: displacement 0.74 mm against a 0.5 mm limit.",
    },
    displacement: 0.7412,
  }),
  "fail-both": failsBoth,
  yields: withSummary({
    verdict: {
      outcome: "yields",
      pass: false,
      headline:
        "Yields: safety factor 0.82 against a target of 2, and displacement 1.31 mm against a 0.5 mm limit.",
    },
    sf: 0.8213,
    displacement: 1.3112,
  }),
  "no-target": withSummary(
    {
      verdict: {
        outcome: "unchecked",
        pass: null,
        headline: "No pass/fail criteria set: minimum safety factor 5.41.",
        notes: ["No pass/fail target is set: set a target safety factor to get a pass or fail."],
        fix: { cmd: "study.set", targetSafetyFactor: 2 },
      },
    },
    { ...baseSnapshot, criteria: { targetSafetyFactor: null, maxDisplacement: null } },
  ),
  caveats: withSummary({
    status: "warning",
    quality: {
      badge: "amber",
      checks: PASS_CHECKS.map((c) =>
        c.id === "singularity"
          ? {
              ...c,
              status: "warn",
              message:
                "2 stress singularities excluded from the peak: the edge of hole2 (+38.42%); the inside corner (+21.7%).",
            }
          : c,
      ),
    },
    singularities: SPOTS,
  }),
  "solver-warnings": withSummary({
    status: "warning",
    quality: {
      badge: "amber",
      checks: PASS_CHECKS.map((c) => (c.id === "solver" ? SOLVER_WARN : c)),
    },
  }),
  "not-trusted": withSummary({
    status: "refused",
    verdict: {
      outcome: "refused",
      pass: null,
      headline: "No result: the solution failed its quality checks.",
      detail: "Numbers are withheld rather than shown wrong.",
      notes: [
        "Try a different mesh size and run again; if it repeats, report it with the study file.",
      ],
      fix: { cmd: "mesh.set", size: "fine" },
    },
    quality: {
      badge: "red",
      checks: [
        {
          id: "equilibrium",
          status: "fail",
          message:
            "Reactions and applied loads differ by 4.2% in force and 6.13% in moment (limit 0.1%): the solution is not in equilibrium, so its stresses cannot be trusted.",
          value: 6.13,
        },
        {
          id: "mesh",
          status: "fail",
          message:
            "The mesh has inverted elements (minimum quality -0.0213), so results are meaningless.",
          value: 3,
        },
      ],
    },
    peaks: REFUSED_PEAKS,
    reactions: [],
  }),
  "free-body": withSummary({
    status: "refused",
    verdict: {
      outcome: "refused",
      pass: null,
      headline: "No result: the part can move freely.",
      detail: "Nothing stops it sliding along X, so there is no static answer.",
      notes: [],
    },
    quality: {
      badge: "red",
      checks: [
        {
          id: "rigidBody",
          status: "fail",
          message:
            "The part can slide along X: no support holds it in that direction. Add a fixture that stops X, or a roller on a face normal to X.",
        },
      ],
    },
    peaks: REFUSED_PEAKS,
    reactions: [],
  }),
  "not-converged": withSummary({
    status: "warning",
    quality: {
      badge: "amber",
      checks: PASS_CHECKS.map((c) =>
        c.id === "convergence"
          ? {
              ...c,
              status: "warn",
              message:
                "The trusted peak stress changed 7.82% when the mesh around the hot spots was halved (limit 5%). Not converged at the inside face of hole3. Use a finer mesh or refine there for a reliable number.",
              value: 7.82,
            }
          : c,
      ),
    },
    peaks: {
      ...baseSummary.peaks,
      vonMises: { ...baseSummary.peaks.vonMises, trusted: false },
    },
  }),
  "stale-changed": stale("The study changed after this run."),
  "stale-failed": stale("Last run failed: the mesher could not mesh face.top."),
  "stale-cancelled": stale("Last run was cancelled."),
  "many-fixtures": withSummary({ reactions: reactions(14) }),
  "long-history": {
    ...baseSnapshot,
    history: [...SENTENCES, ...LONG_HISTORY].map((s, i) => historyRow(i, s)),
  },
  "no-results": { ...baseSnapshot, results: null },
} satisfies Record<string, Snapshot>

export type ReportState = keyof typeof REPORT_STATES

// ---------------------------------------------------------------------------------------------
// Entries. Literal component and state strings: test/gallery-coverage.test.ts reads them, and
// every QualityCheckId needs a ReportPage state named after it.

const doc = (state: ReportState) => () => <ReportDocument snap={REPORT_STATES[state]} />

const noop = () => undefined
const toolbar = (props: Partial<ReportToolbarProps>) => () => (
  <ReportToolbar
    onBack={noop}
    onExport={noop}
    canExport
    exporting={false}
    exported={null}
    {...props}
  />
)

export const entries: readonly GalleryEntry[] = [
  {
    id: "report-pass",
    area: "report",
    component: "ReportPage",
    state: "pass",
    width: 820,
    render: doc("pass"),
  },
  {
    id: "report-fail-sf",
    area: "report",
    component: "ReportPage",
    state: "fails on safety factor only",
    width: 820,
    render: doc("fail-sf"),
  },
  {
    id: "report-fail-displacement",
    area: "report",
    component: "ReportPage",
    state: "fails on displacement only",
    width: 820,
    render: doc("fail-displacement"),
  },
  {
    id: "report-fail-both",
    area: "report",
    component: "ReportPage",
    state: "fails on both",
    width: 820,
    render: doc("fail-both"),
  },
  {
    id: "report-yields",
    area: "report",
    component: "ReportPage",
    state: "yields",
    width: 820,
    render: doc("yields"),
  },
  {
    id: "report-no-target",
    area: "report",
    component: "ReportPage",
    state: "unchecked: no target set",
    width: 820,
    render: doc("no-target"),
  },
  {
    id: "report-caveats",
    area: "report",
    component: "ReportPage",
    state: "singularity: caveats with why and advice",
    width: 820,
    render: doc("caveats"),
  },
  {
    id: "report-solver",
    area: "report",
    component: "ReportPage",
    state: "solver: warnings named",
    width: 820,
    render: doc("solver-warnings"),
  },
  {
    id: "report-convergence",
    area: "report",
    component: "ReportPage",
    state: "convergence: peak did not converge",
    width: 820,
    render: doc("not-converged"),
  },
  {
    id: "report-not-trusted",
    area: "report",
    component: "ReportPage",
    state: "equilibrium: fails, mesh: inverted, not trusted",
    width: 820,
    render: doc("not-trusted"),
  },
  {
    id: "report-mesh",
    area: "report",
    component: "ReportPage",
    state: "mesh: inverted elements, not trusted",
    width: 820,
    render: doc("not-trusted"),
  },
  {
    id: "report-free-body",
    area: "report",
    component: "ReportPage",
    state: "rigidBody: part moves freely, not trusted",
    width: 820,
    render: doc("free-body"),
  },
  {
    id: "report-stale-changed",
    area: "report",
    component: "ReportPage",
    state: "stale: study changed",
    width: 820,
    render: doc("stale-changed"),
  },
  {
    id: "report-stale-failed",
    area: "report",
    component: "ReportPage",
    state: "stale: last run failed",
    width: 820,
    render: doc("stale-failed"),
  },
  {
    id: "report-stale-cancelled",
    area: "report",
    component: "ReportPage",
    state: "stale: last run cancelled",
    width: 820,
    render: doc("stale-cancelled"),
  },
  {
    id: "report-many-fixtures",
    area: "report",
    component: "ReportPage",
    state: "many fixtures",
    width: 820,
    render: doc("many-fixtures"),
  },
  {
    id: "report-long-history",
    area: "report",
    component: "ReportPage",
    state: "long history, agent and person authors",
    width: 820,
    render: doc("long-history"),
  },
  {
    id: "report-no-results",
    area: "report",
    component: "ReportPage",
    state: "no results yet",
    width: 820,
    render: doc("no-results"),
  },
  {
    id: "report-print",
    area: "report",
    component: "ReportPage",
    state: "print layout",
    media: "print",
    width: 820,
    render: doc("caveats"),
  },
  {
    id: "report-toolbar-ready",
    area: "report",
    component: "ReportToolbar",
    state: "ready to export",
    width: 820,
    render: toolbar({}),
  },
  {
    id: "report-toolbar-stale",
    area: "report",
    component: "ReportToolbar",
    state: "export disabled: stale results",
    width: 820,
    render: toolbar({ canExport: false }),
  },
  {
    id: "report-toolbar-exporting",
    area: "report",
    component: "ReportToolbar",
    state: "exporting",
    width: 820,
    render: toolbar({ exporting: true }),
  },
  {
    id: "report-toolbar-exported",
    area: "report",
    component: "ReportToolbar",
    state: "exported",
    width: 820,
    render: toolbar({ exported: "/Users/maya/parts/l-bracket-report.html" }),
  },
]
