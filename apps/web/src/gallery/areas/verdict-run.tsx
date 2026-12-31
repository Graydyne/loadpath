import { STALE_CHANGED } from "@loadpath/study"
import { useState, type ReactNode } from "react"
import { Schema } from "effect"
import {
  ProblemSchema,
  progressOf,
  type JobKind,
  type Problem,
  type RunSnapshot,
  type RunStage,
  type FollowState,
  type RunRecord,
  type StudySnapshot,
  type CandidateRecord,
  NO_READINGS,
  judgeCandidates,
  materialLibrary,
  plasticLimitOf,
  standingOf,
  verdictDiff,
} from "@loadpath/contracts"
import { RunControlView, runActivity } from "@/components/shell/RunControl"
import { ResultsNote } from "@/components/verdict/ResultsNote"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import { IDLE } from "@/state/run"
import {
  ALUMINIUM,
  EQUILIBRIUM_FAIL,
  SPOTS,
  checksWith,
  convergenceWarn,
  customMaterial,
  criteriaOf,
  bucklingFixture,
  thermalFixture,
  thermalStressFixture,
  transientFixture,
  refusedFixture,
  singularityWarn,
  snapshotFixture,
  studyMaterial,
  summaryFixture,
  type SnapshotFixtureInput,
  type SummaryFixtureInput,
} from "../fixtures"
import type { GalleryEntry } from "../types"
import { HistoryChart } from "../../components/verdict/HistoryChart"
import { underStandards } from "../standards-fixtures"
import type { ExecError } from "@/protocol/rpc"

/*
 * Every state of the verdict card and the Run control. Summaries come from gallery/fixtures, which
 * word them through study's verdict, exactly as the server does: an entry states its numbers and
 * criteria, never its headline.
 */

type ProblemJson = typeof ProblemSchema.Encoded
const decodeProblems = (ps: readonly ProblemJson[]): Problem[] =>
  ps.map((p) => Schema.decodeUnknownSync(ProblemSchema)(p))

const TARGET = criteriaOf(2)
const WITH_LIMIT = criteriaOf(2, "3 mm")

/** The study solved with these numbers (by default it holds with room to spare). */
function solved(
  i: Partial<SummaryFixtureInput> = {},
  snap: Omit<SnapshotFixtureInput, "results" | "criteria" | "material"> = {},
): StudySnapshot {
  const input = { criteria: TARGET, vonMises: 54.31, displacement: 0.0886, ...i }
  return snapshotFixture({
    ...snap,
    criteria: input.criteria,
    ...(i.material ? { material: studyMaterial("custom", i.material) } : {}),
    results: summaryFixture(input),
  })
}

/** A material with no yield strength: no safety factor can be computed. */
const NO_YIELD = customMaterial(ALUMINIUM, "Custom alloy", null)
const CAVEATS = [singularityWarn(SPOTS.slice(0, 1)), convergenceWarn(6.2)]

/** A verdict card in its dock, with the details open or closed, and singular spots expanded. */
function Verdict({
  snap,
  open = false,
  spotsOpen = false,
  running = false,
}: {
  snap: StudySnapshot
  open?: boolean
  spotsOpen?: boolean
  running?: boolean
}) {
  const [o, setO] = useState(open)
  return (
    <div className="dock corner-smooth flex max-h-[900px] w-[336px] flex-col overflow-hidden rounded-xl">
      <VerdictPanel
        snap={snap}
        open={o}
        onOpenChange={setO}
        canFillet
        spotsOpen={spotsOpen}
        running={running}
      />
    </div>
  )
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

/** Entries keep `component` and `state` as literals: test/gallery-coverage.test.ts reads them. */
function entry(e: {
  component:
    "VerdictCard" | "RunControl" | "ResultsNote" | "DesignChange" | "Candidates" | "HistoryChart"
  state: string
  width?: number
  render: () => ReactNode
}): GalleryEntry {
  return { id: `${slug(e.component)}-${slug(e.state)}`, area: "verdict-run", ...e }
}

function verdict(e: {
  component: "VerdictCard" | "DesignChange" | "Candidates"
  state: string
  snap: StudySnapshot
  open?: boolean
  spotsOpen?: boolean
  running?: boolean
}): GalleryEntry {
  return entry({
    component: e.component,
    state: e.state,
    width: 336,
    render: () => (
      <Verdict
        snap={e.snap}
        open={e.open ?? false}
        spotsOpen={e.spotsOpen ?? false}
        running={e.running ?? false}
      />
    ),
  })
}

const FAIL_SF: Partial<SummaryFixtureInput> = {
  criteria: WITH_LIMIT,
  vonMises: 167.6,
  displacement: 0.412,
}

/** A pass that says little: the hook's load runs down its back plate into the screws. */
const loadedOnTheWrongFace = (): StudySnapshot => {
  const message =
    "Force-1 on the top of the −Y wall points straight at the lower hole, which Fixed-1 holds: the load runs through the part between them into the support, so little of the part carries it. A larger face points the same way: the top of the arm."
  const summary = summaryFixture({ criteria: criteriaOf(2), vonMises: 2.1, displacement: 0.001 })
  const [problem] = decodeProblems([
    {
      code: "LoadIntoSupport",
      severity: "warning",
      message,
      fix: "Move it.",
      items: [],
      faces: [],
    },
  ])
  return {
    ...snapshotFixture({
      results: { ...summary, verdict: { ...summary.verdict, notes: [message] } },
    }),
    problems: problem === undefined ? [] : [problem],
  }
}

const verdictEntries: GalleryEntry[] = [
  verdict({ component: "VerdictCard", state: "holds: safety factor", snap: solved() }),
  verdict({
    component: "VerdictCard",
    state: "holds: safety factor and displacement",
    snap: solved({ criteria: WITH_LIMIT }),
  }),
  verdict({ component: "VerdictCard", state: "fails: safety factor only", snap: solved(FAIL_SF) }),
  verdict({
    component: "VerdictCard",
    state: "belowStandard: holds a lower target, below the company minimum",
    snap: underStandards(solved({ criteria: criteriaOf(1.5) }), {
      capped: true,
      deviations: [
        "The safety factor 1.80 is below the minimum of 2.0 in Northbeam Engineering standards v3; the study's target is 1.5.",
      ],
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fails: displacement only",
    snap: solved({ criteria: WITH_LIMIT, displacement: 4.94, vonMises: 75.4 }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fails: both, worst first",
    snap: solved({ criteria: WITH_LIMIT, displacement: 4.94, vonMises: 177.4 }),
  }),
  verdict({
    component: "VerdictCard",
    state: "yields: safety factor below 1",
    snap: solved({ vonMises: 301.6, displacement: 1.27 }),
  }),
  verdict({
    component: "VerdictCard",
    state: "yields: no target set",
    snap: solved({ criteria: criteriaOf(null), vonMises: 301.6, displacement: 1.27 }),
  }),
  verdict({
    component: "VerdictCard",
    state: "yieldsLocally: plastic strain within its limit, springs back, details open",
    open: true,
    snap: solved({
      criteria: criteriaOf(null),
      vonMises: 281.2,
      displacement: 1.27,
      nonlinear: {
        plasticity: true,
        largeDeformation: false,
        reached: 1,
        plasticStrain: {
          peak: {
            value: 0.0041,
            at: [12, 20, 8],
            region: "the bore of the right hole in the base",
          },
          trusted: true,
          limit: plasticLimitOf(null, materialLibrary["al-6061-t6"]),
          curveEnd: 0.1,
          yieldedShare: 0.012,
        },
        unloaded: {
          permanentSet: { value: 0.021, at: [4, 20, 60], region: "the top of the upright" },
          residualStress: {
            value: 118.4,
            at: [12, 20, 8],
            region: "the bore of the right hole in the base",
          },
        },
        incrementCheck: {
          maxIncrement: { first: 0.1, second: 0.05 },
          displacement: { first: 1.27, second: 1.271 },
          plasticStrain: { first: 0.0041, second: 0.00412 },
        },
      },
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "unchecked: no target set, details open",
    open: true,
    snap: solved({ criteria: criteriaOf(null) }),
  }),
  verdict({
    component: "VerdictCard",
    state: "unchecked: no yield strength",
    snap: solved({ material: NO_YIELD }),
  }),
  verdict({
    component: "VerdictCard",
    state: "unchecked: moves too far for a linear analysis",
    snap: solved({ displacement: 218 }),
  }),
  verdict({
    component: "VerdictCard",
    state: "buckles: load factor below its minimum, details open",
    open: true,
    snap: snapshotFixture({
      analysis: { type: "buckling", modes: 4, criteria: { minLoadFactor: 1.5 } },
      results: bucklingFixture(),
    }),
  }),
  // Heat studies: the hottest point, the heat in and the balance in one row; where the heat goes
  // one click away; a transient run's temperatures against time.
  verdict({
    component: "VerdictCard",
    state: "holds: thermal, hottest point under the limit",
    snap: snapshotFixture({
      name: "Bracket thermal",
      analysis: { type: "thermal", criteria: { maxTemperature: "120 °C" } },
      results: thermalFixture(),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "holds: thermal stress, temperatures in the row, details open",
    open: true,
    snap: snapshotFixture({
      name: "Bracket thermal stress",
      analysis: {
        type: "thermalStress",
        referenceTemperature: "20 °C",
        criteria: { targetSafetyFactor: 2, maxDisplacement: null, maxTemperature: null },
      },
      results: thermalStressFixture(),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fails: transient, first over the limit at 6 min 40 s",
    snap: snapshotFixture({
      name: "Bracket warm-up",
      analysis: {
        type: "transientThermal",
        duration: "600 s",
        initialTemperature: "20 °C",
        criteria: { maxTemperature: "60 °C" },
      },
      results: transientFixture(),
    }),
  }),
  entry({
    component: "HistoryChart",
    state: "hottest and coldest over 10 min, the 60 °C limit dashed",
    width: 336,
    render: () => (
      <div className="p-4">
        <HistoryChart
          history={{ points: transientFixture().history, duration: 600 }}
          limit={{ value: 60, text: "60 °C" }}
        />
      </div>
    ),
  }),
  verdict({
    component: "VerdictCard",
    state: "refused: failed its quality checks, details open",
    open: true,
    snap: snapshotFixture({ results: refusedFixture() }),
  }),
  verdict({
    component: "VerdictCard",
    state: "green: trusted, details open",
    open: true,
    snap: solved(),
  }),
  verdict({
    component: "VerdictCard",
    state: "amber: caveats, details open",
    open: true,
    snap: solved({
      vonMises: 104.5,
      trusted: false,
      checks: checksWith(...CAVEATS),
      singularities: SPOTS.slice(0, 1),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "holds with its load on the wrong face: the setup warning beside it",
    snap: loadedOnTheWrongFace(),
  }),
  verdict({
    component: "VerdictCard",
    state: "red: not trusted, details open",
    open: true,
    snap: solved({ vonMises: 77.8, checks: checksWith(EQUILIBRIUM_FAIL) }),
  }),
  verdict({
    component: "VerdictCard",
    state: "pass: every check passes",
    open: true,
    snap: solved(),
  }),
  verdict({
    component: "VerdictCard",
    state: "warn: convergence and a singular edge",
    open: true,
    snap: solved({
      vonMises: 149,
      trusted: false,
      checks: checksWith(...CAVEATS),
      singularities: SPOTS.slice(0, 1),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fail: equilibrium check",
    open: true,
    snap: solved({ ...FAIL_SF, criteria: TARGET, checks: checksWith(EQUILIBRIUM_FAIL) }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fix: use a finer mesh, on the convergence check",
    open: true,
    snap: solved({
      vonMises: 104.5,
      trusted: false,
      checks: checksWith(convergenceWarn(6.2)),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-failed: last run failed",
    snap: solved(FAIL_SF, {
      stale: "Last run failed: the mesher ran out of memory at 2.4 million elements.",
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-cancelled: last run cancelled",
    snap: solved(FAIL_SF, { stale: "Last run was cancelled." }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-changed: fails on both",
    snap: solved(
      { criteria: WITH_LIMIT, displacement: 4.94, vonMises: 177.4 },
      { stale: STALE_CHANGED },
    ),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-running: rerun going, fails on both",
    running: true,
    snap: solved(
      { criteria: WITH_LIMIT, displacement: 4.94, vonMises: 177.4 },
      { stale: STALE_CHANGED },
    ),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-changed: study changed, ready",
    snap: solved({}, { stale: STALE_CHANGED }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-changed: study changed, blocked",
    snap: solved(FAIL_SF, {
      stale: STALE_CHANGED,
      problems: [
        {
          code: "NoLoads",
          severity: "error",
          message: "No loads are applied, so there is nothing to analyse.",
          fix: "Add a load.",
        },
      ],
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "long place names",
    snap: solved({
      criteria: criteriaOf(2.5, "0.25 mm"),
      weakestRegion:
        "the inside fillet where the left mounting flange meets the stiffening rib behind hole_mount_rear_left_upper",
      vonMises: 125.7,
      displacement: 0.3125,
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "huge numbers",
    snap: solved({
      criteria: criteriaOf(1.5, "1500 mm"),
      material: customMaterial(ALUMINIUM, "Maraging steel", "1250 GPa"),
      vonMises: 1038.6,
      displacement: 1234.5678,
      elements: 4_812_377,
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "tiny numbers",
    snap: solved({
      criteria: criteriaOf(null),
      vonMises: 0.000_031_2,
      displacement: 0.000_000_874,
      elements: 12,
    }),
  }),
]

// ---------------------------------------------------------------------------------------------
// Run control

const ERRORS = decodeProblems([
  { code: "NoMaterial", severity: "error", message: "No material", fix: "Assign a material." },
  {
    code: "NoSupports",
    severity: "error",
    message: "No fixtures",
    fix: "Hold the part somewhere.",
  },
  { code: "NoLoads", severity: "error", message: "No loads", fix: "Add a force or pressure." },
])
const WARNINGS = decodeProblems([
  {
    code: "SuspiciousMagnitude",
    severity: "warning",
    message: "Force-1 is 500 kN",
    fix: "Check the unit: 500 N is more usual for a part this size.",
    items: ["load-1"],
  },
])

/** A busy job, `pct` percent into `stage` (null: it has not reported). */
const busy = (kind: JobKind, stage: RunStage | null, pct: number): RunSnapshot => ({
  state: "busy",
  kind,
  progress: stage === null ? null : progressOf(stage, pct / 100),
  startedAt: "2026-12-03T12:04:00Z",
})

function Run(props: {
  problems?: readonly Problem[]
  results?: StudySnapshot["results"]
  run?: RunSnapshot
  /** Seconds since the run started, for the time-left estimate. */
  elapsed?: number
  open?: boolean
  cancelOpen?: boolean
  runError?: ExecError
}) {
  const [open, setOpen] = useState(props.open ?? false)
  const now = 1_000_000
  const job = props.run ?? { state: "idle" }
  const activity = runActivity(
    job,
    job.state === "busy" && job.progress !== null
      ? {
          state: "running",
          progress: { progress: job.progress, at: now },
          startedAt: now - (props.elapsed ?? 0) * 1000,
          by: { kind: "human", name: "You" },
        }
      : IDLE,
  )
  return (
    <div className="dock corner-smooth flex h-11 w-fit items-center rounded-full px-1">
      <RunControlView
        problems={props.problems ?? []}
        results={props.results ?? null}
        activity={activity}
        runError={props.runError ?? null}
        problemsOpen={open}
        onProblemsOpenChange={setOpen}
        cancelOpen={props.cancelOpen ?? false}
      />
    </div>
  )
}

const fresh = solved(FAIL_SF).results
const stale = solved(FAIL_SF, { stale: "Last run was cancelled." }).results

/** A mesh that failed on a face the import report flagged, as the server says it. */
const MESH_FAILED: ExecError = {
  code: "MeshingFailed",
  retry: "never",
  message:
    "Gmsh could not mesh the fillet between the base and the upright (a sliver face in the import report).",
  fix: "Try a smaller mesh size, remove tiny features (sliver faces, short edges) or repair the CAD.",
  details: {
    faces: ["f7"],
    places: ["the fillet between the base and the upright (a sliver face in the import report)"],
    likely: false,
  },
}

const runEntries: GalleryEntry[] = [
  entry({ component: "RunControl", state: "ready", render: () => <Run /> }),
  entry({
    component: "RunControl",
    state: "creating mesh: 30%",
    render: () => <Run run={busy("mesh", "meshing", 30)} elapsed={2} />,
  }),
  entry({
    component: "RunControl",
    state: "mesh failed on a named face, Refine here",
    width: 420,
    render: () => <Run runError={MESH_FAILED} />,
  }),
  entry({ component: "RunControl", state: "up to date", render: () => <Run results={fresh} /> }),
  entry({
    component: "RunControl",
    state: "1 warning, list open",
    width: 420,
    render: () => <Run problems={WARNINGS} open />,
  }),
  entry({
    component: "RunControl",
    state: "blocked by 1 problem",
    render: () => <Run problems={ERRORS.slice(0, 1)} />,
  }),
  entry({
    component: "RunControl",
    state: "blocked by 3 problems, list open",
    width: 420,
    render: () => <Run problems={ERRORS} open />,
  }),
  entry({
    component: "RunControl",
    state: "meshing: 9%",
    render: () => <Run run={busy("run", "meshing", 30)} elapsed={2} />,
  }),
  entry({
    component: "RunControl",
    state: "solving: 41% with time left",
    render: () => <Run run={busy("run", "solving", 30)} elapsed={50} />,
  }),
  entry({
    component: "RunControl",
    state: "checking-singularities: 78%",
    render: () => <Run run={busy("run", "checking-singularities", 40)} elapsed={95} />,
  }),
  entry({
    component: "RunControl",
    state: "post: finishing",
    render: () => <Run run={busy("run", "post", 50)} elapsed={130} />,
  }),
  entry({
    component: "RunControl",
    state: "cancel confirm",
    width: 440,
    render: () => <Run run={busy("run", "solving", 70)} elapsed={70} cancelOpen />,
  }),
  entry({
    component: "RunControl",
    state: "cancelled, last results kept",
    render: () => <Run results={stale} />,
  }),
  entry({
    component: "RunControl",
    state: "opening a study",
    render: () => <Run run={busy("open", null, 0)} />,
  }),
  entry({
    component: "RunControl",
    state: "importing a part",
    render: () => <Run run={busy("import", null, 64)} />,
  }),
  entry({
    component: "RunControl",
    state: "writing a report",
    render: () => <Run run={busy("report", null, 12)} />,
  }),
  entry({
    component: "RunControl",
    state: "slowest stage: half an hour left",
    render: () => <Run run={busy("run", "checking-singularities", 6)} elapsed={4000} />,
  }),
  entry({
    component: "RunControl",
    state: "sweep running",
    render: () => <Run run={busy("sweep", null, 37)} elapsed={200} />,
  }),
]

/**
 * Every state of the Run control in one frame, so the stable-slot rule can compare them: the slot
 * keeps one width, the Run button and the percent keep their place (layout audit #1, #9).
 */
function EveryRunState() {
  return (
    <div className="flex flex-col items-start gap-2">
      <Run problems={ERRORS} />
      <Run problems={ERRORS.slice(0, 1)} />
      <Run />
      <Run problems={WARNINGS} />
      <Run results={fresh} />
      <Run results={stale} />
      <Run run={busy("run", "meshing", 5)} elapsed={2} />
      <Run run={busy("run", "solving", 30)} elapsed={50} />
      <Run run={busy("run", "checking-singularities", 40)} elapsed={95} />
      <Run run={busy("run", "post", 100)} elapsed={130} />
      <Run run={busy("sweep", null, 37)} elapsed={200} />
    </div>
  )
}

runEntries.push(
  entry({
    component: "RunControl",
    state: "every state, one slot",
    render: () => <EveryRunState />,
  }),
)

/** Saved results that could not be opened with the study, in the session's words. */
const DAMAGED_NOTE =
  "The saved results of this study could not be read (the file is damaged or incomplete), so they were not used. Run the study again to see results."

const noteEntries: GalleryEntry[] = [
  entry({
    component: "ResultsNote",
    state: "saved results unreadable",
    width: 336,
    render: () => (
      <div className="dock corner-smooth w-[336px] overflow-hidden rounded-xl">
        <ResultsNote note={DAMAGED_NOTE} running={false} />
      </div>
    ),
  }),
  entry({
    component: "ResultsNote",
    state: "while the run goes",
    width: 336,
    render: () => (
      <div className="dock corner-smooth w-[336px] overflow-hidden rounded-xl">
        <ResultsNote note={DAMAGED_NOTE} running />
      </div>
    ),
  }),
]

/** The run before this one, on the part as it was: it held, and the weakest spot was a hole. */
const BEFORE: RunRecord = {
  finishedAt: "2026-12-01T10:00:00.000Z",
  outcome: "holds",
  safetyFactor: 2.4,
  target: 2,
  displacement: 0.07,
  displacementLimit: null,
  weakest: "the left bolt hole in the base",
  massKg: 0.182,
  trust: "green",
  part: { file: "bracket.step", sha256: "a" },
  setup: "s",
}

const AFTER: RunRecord = {
  ...BEFORE,
  finishedAt: "2026-12-01T10:05:00.000Z",
  outcome: "fails",
  safetyFactor: 1.9,
  weakest: "the slot in the top of the base",
  massKg: 0.171,
  part: { file: "bracket.step", sha256: "b" },
}

const FOLLOWING: FollowState = {
  autoRerun: false,
  by: null,
  watching: "bracket.step",
  changed: null,
}
const CHANGED = { file: "bracket.step", at: "2026-12-01T10:06:00.000Z" }

/** The study solved, with how its verdict changed and how it follows the part's file. */
function followed(follow: FollowState, diff = true): StudySnapshot {
  const snap = solved({ vonMises: 145.2 })
  if (!snap.results) return snap
  const summary = diff
    ? { ...snap.results.summary, diff: verdictDiff(BEFORE, AFTER) }
    : snap.results.summary
  return { ...snap, follow, results: { ...snap.results, summary } }
}

const designEntries: GalleryEntry[] = [
  verdict({
    component: "DesignChange",
    state: "verdict diff after the part changed",
    snap: followed(FOLLOWING),
  }),
  verdict({
    component: "DesignChange",
    state: "part file changed, re-import offered",
    snap: followed({ ...FOLLOWING, changed: CHANGED }, false),
  }),
  verdict({
    component: "DesignChange",
    state: "part file changed, re-running on its own",
    snap: followed({ ...FOLLOWING, autoRerun: true, changed: CHANGED }, false),
  }),
  verdict({
    component: "DesignChange",
    state: "automatic re-runs on, details open",
    snap: followed({ ...FOLLOWING, autoRerun: true }),
    open: true,
  }),
]

/** One version of the bracket run with a goal: candidate `n`. */
const candidate = (n: number, over: Partial<CandidateRecord>): CandidateRecord => ({
  n,
  file: "bracket.step",
  sha256: `${String(n).repeat(12)}${"0".repeat(52)}`,
  finishedAt: `2026-12-01T10:0${n}:00.000Z`,
  trust: "green",
  untrusted: [],
  singularPeak: false,
  massKg: 0.25,
  safetyFactor: 2.4,
  peakStress: 100,
  displacement: 0.1,
  probe: null,
  frequency: null,
  loadFactor: null,
  motion: { kind: "small", share: 0.001 },
  verdict: {
    pass: true,
    headline: "Holds: safety factor 2.5 against a target of 2.",
    missed: [],
    belowStandard: null,
    criteria: { targetSafetyFactor: 2 },
    readings: {
      ...NO_READINGS,
      targetSafetyFactor: {
        value: over.safetyFactor === undefined ? 2.5 : over.safetyFactor,
        floor: 1,
      },
    },
  },
  ...over,
})

const LIMITS = {
  safetyFactor: { limit: 2, set: true },
  displacement: null,
  frequency: null,
  loadFactor: null,
  criteria: { targetSafetyFactor: 2 },
} as const

/** The study solved as candidate `last` of `records`, ranked to keep the safety factor at 2. */
function designed(records: readonly CandidateRecord[], last: number, before: number | null) {
  const snap = solved({ vonMises: 145.2 })
  const design = judgeCandidates(records, { minimise: "mass" }, LIMITS)
  const standing = standingOf(design, last, { before, again: false })
  if (!snap.results) return snap
  const summary =
    standing === null ? snap.results.summary : { ...snap.results.summary, design: standing }
  return { ...snap, design, results: { ...snap.results, summary } }
}

const VERSIONS = [
  candidate(1, { massKg: 0.25, safetyFactor: 3.1 }),
  candidate(2, { massKg: 0.233, safetyFactor: 2.41, trust: "amber" }),
  candidate(3, { massKg: 0.212, safetyFactor: 2.04 }),
  candidate(4, { massKg: 0.198, safetyFactor: null, singularPeak: true, trust: "amber" }),
  candidate(5, { massKg: 0.19, safetyFactor: 1.71 }),
]

const candidateEntries: GalleryEntry[] = [
  verdict({
    component: "Candidates",
    state: "new best, list open",
    snap: designed(VERSIONS.slice(0, 3), 3, 2),
    open: true,
  }),
  verdict({
    component: "Candidates",
    state: "lighter but untrusted at a sharp corner",
    snap: designed(VERSIONS.slice(0, 4), 4, 3),
    open: true,
  }),
  verdict({
    component: "Candidates",
    state: "lighter but misses the target",
    snap: designed(VERSIONS, 5, 3),
  }),
  verdict({
    component: "Candidates",
    state: "lighter but moves too far to judge",
    snap: designed(
      [
        ...VERSIONS.slice(0, 3),
        candidate(4, {
          massKg: 0.198,
          displacement: 218,
          motion: { kind: "small", share: 2.79 },
        }),
      ],
      4,
      3,
    ),
    open: true,
  }),
  verdict({
    component: "Candidates",
    state: "goal set, no candidates yet",
    snap: designed([], 1, null),
    open: true,
  }),
]

export const entries: GalleryEntry[] = [
  ...verdictEntries,
  ...designEntries,
  ...candidateEntries,
  ...runEntries,
  ...noteEntries,
]
