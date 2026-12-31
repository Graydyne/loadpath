import { ReportPending } from "../../components/report/ReportPending"
import { ReportDocument, ReportToolbar } from "../../components/report/ReportPage"
import {
  ExportReportMenuView,
  type ExportReportMenuViewProps,
} from "../../components/report/ExportReportMenu"
import type { ExportState } from "../../lib/report-export"
import type { GalleryEntry } from "../types"
import { STANDARD_CHECK, underStandards } from "../standards-fixtures"
import { formatNumber, type Author, type StudySnapshot } from "@loadpath/contracts"
import { NOT_HELD_HEADLINE, STALE_CHANGED } from "@loadpath/study"
import {
  CLAUDE,
  EQUILIBRIUM_FAIL,
  MAYA,
  DECIDED_NOTES,
  NOTES,
  SPOTS,
  checksWith,
  convergenceWarn,
  criteriaOf,
  reactionsFixture,
  modalFixture,
  refusedFixture,
  thermalFixture,
  singularityWarn,
  snapshotFixture,
  summaryFixture,
  type Check,
  type SnapshotFixtureInput,
  type SummaryFixtureInput,
} from "../fixtures"

/*
 * Report states for the /states gallery (entries below) and test/report-page.test.ts: one solved
 * L-bracket study, varied one fact at a time (verdict outcome, quality, staleness, table sizes).
 * Summaries come from gallery/fixtures, worded through study's verdict as the server words them.
 */

const CODEX: Author = { kind: "agent", name: "Codex" }

type HistoryRow = StudySnapshot["history"][number]
type Sentence = readonly [Author, string, HistoryRow["cmd"]]

const SENTENCES: readonly Sentence[] = [
  [MAYA, "Imported l-bracket.step", { cmd: "geometry.import", path: "l-bracket.step" }],
  [MAYA, "Assigned Aluminium 6061-T6", { cmd: "material.assign", material: "al-6061-t6" }],
  [
    CLAUDE,
    "Named a set of faces: the front hole in the base and the back hole in the base",
    { cmd: "selection.name", name: "holes.mount", target: "hole1" },
  ],
  [
    CLAUDE,
    "Added fixed support on the front hole in the base and the back hole in the base",
    { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  ],
  [
    MAYA,
    "Added force 500 N on the top of the base, −Z",
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  ],
  [
    MAYA,
    "Set the target safety factor to 2 and the displacement limit to 0.5 mm",
    { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "0.5 mm" },
  ],
]

const historyRow = (i: number, [author, text, cmd]: Sentence): HistoryRow => ({
  id: `h-${i + 1}`,
  at: new Date(Date.UTC(2026, 11, 3, 11, 5 + i * 2)).toISOString(),
  author,
  change: text,
  sentence: `${author.name} (${author.kind}): ${text}`,
  cmd,
})

const LONG_HISTORY: readonly Sentence[] = Array.from({ length: 26 }, (_, i) => {
  const author = [MAYA, CLAUDE, CLAUDE, CODEX, MAYA][i % 5] ?? MAYA
  const value = 500 + i * 25
  return [
    author,
    // Worded as the study words it (tidyNumbers groups "1000 N" to "1,000 N").
    `Updated the force on the top of the base: ${formatNumber(value - 25)} N → ${formatNumber(value)} N`,
    { cmd: "load.add", kind: "force", target: "face.top", value: `${value} N`, direction: "-Z" },
  ]
})

const CRITERIA = criteriaOf(2, "0.5 mm")
const MODAL = {
  type: "modal",
  modes: 6,
  range: null,
  criteria: { minFrequency: "100 Hz", avoid: [] },
} as const
const THERMAL = { type: "thermal", criteria: { maxTemperature: "120 °C" } } as const
const HISTORY = SENTENCES.map((s, i) => historyRow(i, s))

/** The bracket solved with these numbers; by default it holds on both criteria. */
const solved = (
  i: Partial<SummaryFixtureInput> = {},
  snap: Omit<SnapshotFixtureInput, "results" | "criteria"> = {},
): StudySnapshot => {
  const input = {
    criteria: CRITERIA,
    vonMises: 54.3081,
    displacement: 0.118765,
    ...i,
  }
  return snapshotFixture({
    history: HISTORY,
    ...snap,
    criteria: input.criteria,
    results: summaryFixture(input),
  })
}

/** A refused run in the bracket study. */
const refused = (summary: Parameters<typeof refusedFixture>[0]): StudySnapshot =>
  snapshotFixture({ history: HISTORY, criteria: CRITERIA, results: refusedFixture(summary) })

const SOLVER_WARN: Check = {
  id: "solver",
  status: "warn",
  message:
    "Trusted with caveats: CalculiX warned that the load on the top of the base acts on 3 nodes with zero area; and that 12 elements have a Jacobian below 0.000123456.",
  value: 2,
}

const MESH_FAIL: Check = {
  id: "mesh",
  status: "fail",
  message: "The mesh has inverted elements (minimum quality -0.0213), so results are meaningless.",
  value: 3,
}

/** The solver's words for a part nothing holds along X. */
const FREE_X = {
  message: "The supports do not hold the part: it can still slide along X.",
  fix: "Add or change supports so these motions are blocked: for example fix a face, or add a sliding support whose normal points along the free direction.",
}

/** Every report state the gallery shows. A Record of them, so a missing or extra state does not compile. */
export type ReportState =
  | "pass"
  | "declared-checks"
  | "fail-sf"
  | "fail-displacement"
  | "fail-both"
  | "yields"
  | "no-target"
  | "caveats"
  | "solver-warnings"
  | "not-trusted"
  | "free-body"
  | "not-converged"
  | "stale-changed"
  | "stale-failed"
  | "stale-cancelled"
  | "many-fixtures"
  | "long-history"
  | "review-notes"
  | "no-results"
  | "modal-checks"
  | "thermal-checks"
  | "company-standards"

/** Annotated: the inferred snapshot type is too long for the compiler to write out (TS7056). */
export const REPORT_STATES: Readonly<Record<ReportState, StudySnapshot>> = {
  pass: solved(),
  // Checks declared ahead of the specs that fill them (docs/specs/*/00), each passing.
  "declared-checks": solved({
    checks: [
      ...checksWith(),
      {
        id: "modeShape",
        status: "pass",
        message: "Each mode bends the whole part, not one element.",
      },
      {
        id: "massParticipation",
        status: "pass",
        message: "The modes found move most of the part's mass.",
      },
      {
        id: "timeStep",
        status: "pass",
        message: "The time step is short enough to follow the heating.",
      },
      {
        id: "notch",
        status: "pass",
        message: "The peak is not in a notch, so no notch factor applies.",
      },
      {
        id: "idealisation",
        status: "pass",
        message: "The part's proportions suit shells and beams.",
      },
      { id: "ties", status: "pass", message: "Every bonded face is tied." },
      { id: "bodyBalance", status: "pass", message: "The forces on each body balance." },
      { id: "contact", status: "pass", message: "Every contact closed and held." },
      { id: "connectors", status: "pass", message: "Each connector carries its load." },
      {
        id: "preload",
        status: "pass",
        message:
          "The bolt reached its preload within < 0.01% when tightened (limit 1%), and the service step kept it tight.",
      },
      {
        id: "meshIndependence",
        status: "pass",
        message: "Peak stress is 31.7 MPa within 0.1% on three meshes.",
      },
      {
        id: "increments",
        status: "pass",
        message: "The whole load was applied in 12 increments over 2 steps, each converged.",
      },
      {
        id: "incrementSize",
        status: "pass",
        message:
          "The answer held with the largest load step halved (10% to 5% of the load): the largest displacement moved +0.1% (limits 2% and 5%).",
      },
      {
        id: "curveRange",
        status: "pass",
        message:
          "The plastic strain (0.41% at most) stays within the curve's data, which reach 10%.",
      },
      {
        id: "rotation",
        status: "warn",
        message:
          "The part turns 9.2° at the tip of the arm, past the 5.7° a small-deflection answer allows. Turn large deformation on and run again.",
      },
    ],
  }),
  "fail-sf": solved({ vonMises: 177.3 }),
  "fail-displacement": solved({ displacement: 0.74 }),
  "fail-both": solved({ vonMises: 177.3, displacement: 0.74 }),
  yields: solved({ vonMises: 293.8, displacement: 1.31 }),
  "no-target": solved({ criteria: criteriaOf(null) }),
  caveats: solved({ checks: checksWith(singularityWarn(SPOTS)), singularities: SPOTS }),
  "solver-warnings": solved({ checks: checksWith(SOLVER_WARN) }),
  "not-trusted": refused({ checks: checksWith(EQUILIBRIUM_FAIL, MESH_FAIL) }),
  "free-body": refused({
    headline: NOT_HELD_HEADLINE,
    detail: FREE_X.message,
    notes: [FREE_X.fix],
    checks: [{ id: "rigidBody", status: "fail", message: `${FREE_X.message} ${FREE_X.fix}` }],
  }),
  "not-converged": solved({
    trusted: false,
    checks: checksWith(convergenceWarn(7.82, ["the bore of the right hole in the base"])),
  }),
  "stale-changed": solved({}, { stale: STALE_CHANGED }),
  "stale-failed": solved({}, { stale: "Last run failed: the mesher could not mesh face.top." }),
  "stale-cancelled": solved({}, { stale: "Last run was cancelled." }),
  "many-fixtures": solved({ reactions: reactionsFixture(14) }),
  "long-history": solved(
    {},
    { history: [...SENTENCES, ...LONG_HISTORY].map((s, i) => historyRow(i, s)) },
  ),
  // Open notes only: the resolved one is left out of the report.
  "review-notes": solved(
    {},
    {
      markups: [DECIDED_NOTES.replied, NOTES.gone, NOTES.resultAnchored, DECIDED_NOTES.resolved],
    },
  ),
  "no-results": snapshotFixture({ history: HISTORY, criteria: CRITERIA, results: null }),
  "company-standards": underStandards(solved(), {
    capped: false,
    deviations: [],
    check: STANDARD_CHECK,
  }),
  "modal-checks": snapshotFixture({
    history: HISTORY,
    analysis: MODAL,
    results: modalFixture([
      {
        id: "modesFound",
        status: "warn",
        message: "Found 3 of the 6 modes asked for below 2000 Hz.",
      },
      {
        id: "rigidModes",
        status: "pass",
        message: "The supports hold the part: no rigid-body modes.",
      },
    ]),
  }),
  "thermal-checks": snapshotFixture({
    history: HISTORY,
    analysis: THERMAL,
    results: thermalFixture([
      { id: "heatBalance", status: "warn", message: "Heat in and out differ by 2.4%.", value: 2.4 },
    ]),
  }),
}

// ---------------------------------------------------------------------------------------------
// Entries. Literal component and state strings: test/gallery-coverage.test.ts reads them, and
// every QualityCheckId needs a ReportPage state named after it.

const doc = (state: ReportState) => () => <ReportDocument snap={REPORT_STATES[state]} />

const noop = () => undefined
/** The toolbar with its export menu in one of the menu's states. */
const toolbar =
  (state: ExportState, props: Partial<ExportReportMenuViewProps> = {}) =>
  () => (
    <ReportToolbar
      onBack={noop}
      exportMenu={<ExportReportMenuView state={state} canExport onExport={noop} {...props} />}
      openedBy={null}
    />
  )

const exportMenu =
  (state: ExportState, props: Partial<ExportReportMenuViewProps> = {}) =>
  () => (
    <div className="flex justify-end p-3">
      <ExportReportMenuView state={state} canExport onExport={noop} {...props} />
    </div>
  )

export const entries: readonly GalleryEntry[] = [
  {
    id: "report-pending",
    area: "report",
    component: "ReportPending",
    state: "opening: the report's code is loading",
    width: 820,
    render: () => <ReportPending />,
  },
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
    id: "report-plot-loading",
    area: "report",
    component: "ReportPage",
    state: "plot result still loading: its place and shape are held",
    width: 820,
    render: () => {
      const snap = REPORT_STATES.pass
      const results = snap.results
      const skin = { positions: "p", indices: "i", faceIds: "f", vertices: 3, triangles: 1 }
      return <ReportDocument snap={{ ...snap, results: results && { ...results, skin } }} />
    },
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
    id: "report-modes-found",
    area: "report",
    component: "ReportPage",
    state: "modesFound: fewer modes than asked for",
    width: 820,
    render: doc("modal-checks"),
  },
  {
    id: "report-rigid-modes",
    area: "report",
    component: "ReportPage",
    state: "rigidModes: none, frequency study",
    width: 820,
    render: doc("modal-checks"),
  },
  {
    id: "report-declared-modeShape",
    area: "report",
    component: "ReportPage",
    state: "modeShape: each mode a shape of the whole part",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-massParticipation",
    area: "report",
    component: "ReportPage",
    state: "massParticipation: most of the mass moves",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-timeStep",
    area: "report",
    component: "ReportPage",
    state: "timeStep: short enough for the heating",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-notch",
    area: "report",
    component: "ReportPage",
    state: "notch: no notch at the peak",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-idealisation",
    area: "report",
    component: "ReportPage",
    state: "idealisation: proportions suit the model",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-ties",
    area: "report",
    component: "ReportPage",
    state: "ties: every bonded face tied",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-bodyBalance",
    area: "report",
    component: "ReportPage",
    state: "bodyBalance: each body balances",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-contact",
    area: "report",
    component: "ReportPage",
    state: "contact: closed and held",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-company-standards",
    area: "report",
    component: "ReportPage",
    state: "standard: a required mesh-convergence study is missing",
    width: 820,
    render: doc("company-standards"),
  },
  {
    id: "report-declared-connectors",
    area: "report",
    component: "ReportPage",
    state: "connectors: each carries its load",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-preload",
    area: "report",
    component: "ReportPage",
    state: "preload: each bolt reached its preload and kept it",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-increments",
    area: "report",
    component: "ReportPage",
    state: "increments: the whole load applied, every increment converged",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-incrementSize",
    area: "report",
    component: "ReportPage",
    state: "incrementSize: the answer held with half the load step",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-curveRange",
    area: "report",
    component: "ReportPage",
    state: "curveRange: plastic strain within the curve's data",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-rotation",
    area: "report",
    component: "ReportPage",
    state: "rotation: a linear run turned too far, large deformation suggested",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-declared-meshIndependence",
    area: "report",
    component: "ReportPage",
    state: "meshIndependence: three meshes agree",
    width: 820,
    render: doc("declared-checks"),
  },
  {
    id: "report-heat-balance",
    area: "report",
    component: "ReportPage",
    state: "heatBalance: heat in and out differ",
    width: 820,
    render: doc("thermal-checks"),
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
    id: "report-review-notes",
    area: "report",
    component: "ReportPage",
    state: "review notes: open ones, gone and on results",
    width: 820,
    render: doc("review-notes"),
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
    render: toolbar({ phase: "idle" }),
  },
  {
    id: "report-toolbar-agent",
    area: "report",
    component: "ReportToolbar",
    state: "opened by an agent's report.show",
    width: 820,
    render: () => (
      <ReportToolbar
        onBack={noop}
        exportMenu={<ExportReportMenuView state={{ phase: "idle" }} canExport onExport={noop} />}
        openedBy={{ kind: "agent", name: "Claude" }}
      />
    ),
  },
  {
    id: "report-toolbar-stale",
    area: "report",
    component: "ReportToolbar",
    state: "export disabled: stale results",
    width: 820,
    render: toolbar({ phase: "idle" }, { canExport: false }),
  },
  {
    id: "report-toolbar-exporting",
    area: "report",
    component: "ReportToolbar",
    state: "exporting",
    width: 820,
    render: toolbar({ phase: "exporting", format: "pdf" }),
  },
  {
    id: "report-toolbar-exported",
    area: "report",
    component: "ReportToolbar",
    state: "exported",
    width: 820,
    render: toolbar({
      phase: "done",
      written: {
        path: "/Users/maya/parts/l-bracket-report.pdf",
        format: "pdf",
        bytes: 1_840_000,
        images: ["setup", "vonMises", "displacement", "safetyFactor"],
      },
    }),
  },
  {
    id: "report-export-idle",
    area: "report",
    component: "ExportReportMenu",
    state: "idle",
    width: 820,
    render: exportMenu({ phase: "idle" }),
  },
  {
    id: "report-export-choosing",
    area: "report",
    component: "ExportReportMenu",
    state: "choosing a format",
    width: 820,
    render: exportMenu({ phase: "choosing" }, { defaultOpen: true }),
  },
  {
    id: "report-export-exporting",
    area: "report",
    component: "ExportReportMenu",
    state: "exporting a PDF",
    width: 820,
    render: exportMenu({ phase: "exporting", format: "pdf" }),
  },
  {
    id: "report-export-done",
    area: "report",
    component: "ExportReportMenu",
    state: "done: Word document saved",
    width: 820,
    render: exportMenu({
      phase: "done",
      written: {
        path: "/Users/maya/parts/l-bracket-report.docx",
        format: "docx",
        bytes: 412_000,
        images: ["setup", "vonMises", "displacement", "safetyFactor"],
      },
    }),
  },
  {
    id: "report-export-failed",
    area: "report",
    component: "ExportReportMenu",
    state: "failed: no Chromium to print the PDF",
    width: 820,
    render: exportMenu({
      phase: "failed",
      format: "pdf",
      message:
        "PDF reports are printed by Chromium, and none could be started (tried Google Chrome, Microsoft Edge, Playwright's Chromium).",
      fix: 'Install Google Chrome or Microsoft Edge, or set LOADPATH_CHROMIUM to a Chromium executable. Or export "html" or "docx", which need no browser.',
    }),
  },
  {
    id: "report-export-stale",
    area: "report",
    component: "ExportReportMenu",
    state: "idle, disabled: stale results",
    width: 820,
    render: exportMenu({ phase: "idle" }, { canExport: false }),
  },
  {
    id: "report-export-viewer-exporting",
    area: "report",
    component: "ExportReportMenu",
    state: "exporting the 3D viewer",
    width: 820,
    render: exportMenu({ phase: "exporting", format: "viewer" }),
  },
  {
    id: "report-export-vtu-done",
    area: "report",
    component: "ExportReportMenu",
    state: "done: VTU saved, says what opens it",
    width: 820,
    render: exportMenu({
      phase: "done",
      written: {
        path: "/Users/maya/parts/l-bracket-results.vtu",
        format: "vtu",
        bytes: 7_287_714,
        note: "The solved mesh (26,001 quadratic tetrahedra) and every nodal field, for ParaView.",
      },
    }),
  },
  {
    id: "report-export-gif-failed",
    area: "report",
    component: "ExportReportMenu",
    state: "failed: animation of a part that does not move",
    width: 820,
    render: exportMenu({
      phase: "failed",
      format: "gif",
      message: "The animation could not be made: the run has no displacement to draw.",
      fix: "Run the study again, then export.",
    }),
  },
]
