import { useEffect, useRef, useState, type ReactNode } from "react"
import { Schema } from "effect"
import {
  ProblemSchema,
  ResultSummarySchema,
  StudySnapshotSchema,
  type JobKind,
  type Problem,
  type RunSnapshot,
  type RunStage,
  type StudySnapshot,
  type VerdictOutcome,
} from "@loadpath/contracts"
import { RunControlView, runActivity } from "@/components/shell/RunControl"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import type { GalleryEntry } from "../types"

/*
 * Every state of the verdict card and the Run control, from the real contract types with mock
 * data. Headlines are written the way the server writes them (docs/ARCHITECTURE.md, "Verdict").
 * Fixtures are written as the wire JSON and decoded with the contract schemas, so a fixture the
 * server could not send does not load.
 */

type Encoded<S extends { readonly Encoded: unknown }> = S["Encoded"]
type SnapshotJson = Encoded<typeof StudySnapshotSchema>
type SummaryJson = Encoded<typeof ResultSummarySchema>
type ProblemJson = Encoded<typeof ProblemSchema>
const decodeSnapshot = Schema.decodeUnknownSync(StudySnapshotSchema)
const decodeProblems = (ps: readonly ProblemJson[]): Problem[] =>
  ps.map((p) => Schema.decodeUnknownSync(ProblemSchema)(p))

const at = [12, 4, 30] as const
const human = { kind: "human", name: "Maya" } as const
const agent = { kind: "agent", name: "Claude" } as const

const PASS_CHECKS: SummaryJson["quality"]["checks"] = [
  { id: "equilibrium", status: "pass", message: "Residual 0.0001%.", value: 0.0001 },
  { id: "mesh", status: "pass", message: "All elements well shaped.", value: 0 },
  { id: "singularity", status: "pass", message: "No singular edges." },
  { id: "convergence", status: "pass", message: "Peak moved 0.8% on refinement.", value: 0.8 },
  { id: "rigidBody", status: "pass", message: "All rigid-body motion is restrained." },
  { id: "solver", status: "pass", message: "CalculiX finished without warnings." },
]

const PASS_FOR: { readonly [K in VerdictOutcome]: boolean | null } = {
  holds: true,
  fails: false,
  yields: false,
  unchecked: null,
  refused: null,
}

interface SummaryOver {
  readonly outcome: VerdictOutcome
  readonly headline: string
  readonly detail?: string
  readonly notes?: readonly string[]
  readonly badge?: SummaryJson["quality"]["badge"]
  readonly checks?: SummaryJson["quality"]["checks"]
  readonly vonMises?: number | null
  readonly trusted?: boolean
  readonly displacement?: number | null
  readonly sf?: number | null
  readonly target?: number | null
  readonly singularities?: SummaryJson["singularities"]
  readonly elements?: number
  readonly fix?: SummaryJson["verdict"]["fix"]
}

function summary(o: SummaryOver): SummaryJson {
  const vm = o.vonMises === undefined ? 50.98 : o.vonMises
  const disp = o.displacement === undefined ? 0.0886 : o.displacement
  return {
    status: o.outcome === "refused" ? "refused" : o.badge === "green" ? "ok" : "warning",
    verdict: {
      outcome: o.outcome,
      headline: o.headline,
      detail:
        o.detail ??
        `Weakest at the top of the base, next to hole1: von Mises ${vm ?? 0} MPa against a yield strength of 276 MPa.`,
      pass: PASS_FOR[o.outcome],
      notes: [...(o.notes ?? [])],
      ...(o.fix ? { fix: o.fix } : {}),
    },
    quality: { badge: o.badge ?? "green", checks: o.checks ?? PASS_CHECKS },
    peaks: {
      vonMises: {
        value: vm,
        unit: "MPa",
        at,
        region: "the top of the base, next to hole1",
        trusted: o.trusted ?? true,
        min: vm === null ? null : { value: 0.012, at, region: "the free end of the tab" },
      },
      displacement: {
        value: disp,
        unit: "mm",
        at,
        region: "the free end of the tab",
        min: disp === null ? null : { value: 0, at, region: "the mount holes" },
      },
      safetyFactor: {
        min: o.sf === undefined ? 5.41 : o.sf,
        target: o.target === undefined ? 2 : o.target,
        at,
      },
    },
    reactions: [
      { itemId: "support-1", name: "Fixed-1", force: [0.0000003, -12.5, 250], magnitude: 250.3 },
      { itemId: "support-2", name: "Fixed-2", force: [-0.0000001, 12.5, 250], magnitude: 250.3 },
    ],
    appliedTotal: [0, 0, -500],
    mesh: { nodes: 41_220, elements: o.elements ?? 26_001, size: 1.95 },
    singularities: [...(o.singularities ?? [])],
    units: { length: "mm", force: "N", stress: "MPa" },
  }
}

const items: SnapshotJson["items"] = [
  {
    id: "support-1",
    kind: "support",
    type: "fixed",
    name: null,
    label: "Fixed-1",
    sentence: "Fixed on holes.mount[*]",
    suppressed: false,
    createdBy: agent,
    faces: ["f3", "f4"],
    status: "ok",
    command: { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  },
  {
    id: "load-1",
    kind: "load",
    type: "force",
    name: null,
    label: "Force-1",
    sentence: "Force 500 N on face.top, −Z",
    suppressed: false,
    createdBy: human,
    faces: ["f9"],
    status: "ok",
    command: {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    },
  },
]

interface SnapOver {
  readonly results: SummaryJson | null
  readonly stale?: string
  readonly problems?: readonly ProblemJson[]
  readonly target?: number | null
  readonly limit?: { value: number; text: string } | null
  readonly yieldStress?: number | null
}

function snapshot(o: SnapOver): StudySnapshot {
  return decodeSnapshot({
    version: 12,
    name: "Bracket",
    file: null,
    geometry: {
      status: "loaded",
      path: "solidcraft://active",
      sha256: "0".repeat(64),
      bbox: { min: [0, 0, 0], max: [80, 40, 30] },
      bodies: [],
      faces: [],
      edges: [],
      features: [],
      tessellation: null,
    },
    selections: [],
    material: {
      id: "al-6061-t6",
      name: "6061-T6 aluminium",
      E: 68_900,
      nu: 0.33,
      density: 2.7e-9,
      yield: o.yieldStress === undefined ? 276 : o.yieldStress,
      printed: false,
      createdBy: agent,
    },
    items,
    mesh: { size: "auto", lastGlobalSize: 1.95 },
    criteria: {
      targetSafetyFactor: o.target === undefined ? 2 : o.target,
      maxDisplacement: o.limit === undefined ? null : o.limit,
    },
    problems: [...(o.problems ?? [])],
    history: [],
    canUndo: true,
    canRedo: false,
    run: { state: "idle" },
    results:
      o.results === null
        ? null
        : {
            stale: o.stale !== undefined,
            staleReason: o.stale ?? null,
            finishedAt: "2026-12-03T12:05:00Z",
            summary: o.results,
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
  } satisfies SnapshotJson)
}

const LIMIT = { value: 3, text: "3 mm" }

const CAVEAT_CHECKS: SummaryJson["quality"]["checks"] = [
  ...PASS_CHECKS.filter((c) => c.id !== "singularity" && c.id !== "convergence"),
  {
    id: "singularity",
    status: "warn",
    message: "1 sharp edge grew 17.5% on refinement.",
    value: 17.545,
  },
  {
    id: "convergence",
    status: "warn",
    message:
      "The trusted peak stress changed 6.2% when the mesh around the hot spots was halved (limit 5%). Use a finer mesh, or refine the mesh there, for a reliable number.",
    value: 6.2,
    fix: { cmd: "mesh.set", size: "fine" },
  },
]

const SINGULAR: SummaryJson["singularities"] = [
  {
    at,
    region: "edge of hole3 on the underside of the base",
    growthPct: 17.545,
    why: "A sharp inside corner concentrates stress without limit as the mesh gets finer.",
    advice: "Add a 2 mm fillet, or judge the part by the stress a little away from the edge.",
  },
]

/** A hot spot of unknown cause: the server suggests refining the mesh there. */
const UNKNOWN_SPOT: SummaryJson["singularities"] = [
  {
    at,
    region: "face where the rib meets the base",
    growthPct: 24.1,
    why: "The stress here kept rising as the mesh got finer, and the geometry does not say why.",
    advice: "Refine the mesh here and run again to see whether it settles.",
    fix: { cmd: "mesh.refine", target: { query: { near: [...at], count: 1 } }, size: "0.975 mm" },
  },
]

/** A verdict card in its dock, with the details open or closed, and singular spots expanded. */
function Verdict({
  snap,
  open = false,
  spotsOpen = false,
}: {
  snap: StudySnapshot
  open?: boolean
  spotsOpen?: boolean
}) {
  const [o, setO] = useState(open)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!spotsOpen) return
    for (const b of ref.current?.querySelectorAll<HTMLElement>("[aria-expanded=false]") ?? [])
      if (b.textContent?.trim() === "Why") b.click()
  }, [spotsOpen])
  return (
    <div
      ref={ref}
      className="dock corner-smooth flex max-h-[900px] w-[336px] flex-col overflow-hidden rounded-xl"
    >
      <VerdictPanel snap={snap} open={o} onOpenChange={setO} canFillet />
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
  component: "VerdictCard" | "RunControl"
  state: string
  width?: number
  render: () => ReactNode
}): GalleryEntry {
  return { id: `${slug(e.component)}-${slug(e.state)}`, area: "verdict-run", ...e }
}

function verdict(e: {
  component: "VerdictCard"
  state: string
  snap: StudySnapshot
  open?: boolean
  spotsOpen?: boolean
}): GalleryEntry {
  return entry({
    component: e.component,
    state: e.state,
    width: 336,
    render: () => <Verdict snap={e.snap} open={e.open ?? false} spotsOpen={e.spotsOpen ?? false} />,
  })
}

const FAIL_SF = summary({
  outcome: "fails",
  headline: "Fails: safety factor 1.44 against a target of 2.",
  vonMises: 191.7,
  sf: 1.44,
  displacement: 0.412,
})

const NOT_TRUSTED_CHECKS: SummaryJson["quality"]["checks"] = [
  ...PASS_CHECKS.filter((c) => c.id !== "equilibrium"),
  {
    id: "equilibrium",
    status: "fail",
    message: "Reactions differ from the applied load by 14.2%.",
    value: 14.2,
  },
]

const verdictEntries: GalleryEntry[] = [
  verdict({
    component: "VerdictCard",
    state: "holds: safety factor",
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 5.41 against a target of 2.",
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "holds: safety factor and displacement",
    snap: snapshot({
      limit: LIMIT,
      results: summary({
        outcome: "holds",
        headline:
          "Holds: safety factor 5.41 against a target of 2, and displacement 0.0886 mm within a 3 mm limit.",
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fails: safety factor only",
    snap: snapshot({ limit: LIMIT, results: FAIL_SF }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fails: displacement only",
    snap: snapshot({
      limit: LIMIT,
      results: summary({
        outcome: "fails",
        headline: "Fails: displacement 4.94 mm against a 3 mm limit.",
        displacement: 4.94,
        sf: 3.2,
        vonMises: 86.25,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fails: both, worst first",
    snap: snapshot({
      limit: LIMIT,
      results: summary({
        outcome: "fails",
        headline:
          "Fails: displacement 4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2.",
        displacement: 4.94,
        sf: 1.36,
        vonMises: 203,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "yields: safety factor below 1",
    snap: snapshot({
      results: summary({
        outcome: "yields",
        headline: "Yields: safety factor 0.80 against a target of 2.",
        sf: 0.8,
        vonMises: 345,
        displacement: 1.27,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "yields: no target set",
    snap: snapshot({
      target: null,
      results: summary({
        outcome: "yields",
        headline: "Yields: safety factor 0.80, below 1.",
        sf: 0.8,
        target: null,
        vonMises: 345,
        displacement: 1.27,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "unchecked: no target set, details open",
    open: true,
    snap: snapshot({
      target: null,
      results: summary({
        outcome: "unchecked",
        headline: "No pass/fail criteria set: minimum safety factor 5.41.",
        target: null,
        notes: ["No pass/fail target is set: set a target safety factor to get a pass or fail."],
        fix: { cmd: "study.set", targetSafetyFactor: 2 },
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "unchecked: no yield strength",
    snap: snapshot({
      yieldStress: null,
      results: summary({
        outcome: "unchecked",
        headline:
          "Peak stress 50.98 MPa; no safety factor because PLA (printed) has no yield strength.",
        detail: "Weakest at the top of the base, next to hole1: von Mises 50.98 MPa.",
        sf: null,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "refused: failed its quality checks, details open",
    open: true,
    snap: snapshot({
      results: summary({
        outcome: "refused",
        headline: "No result: the solution failed its quality checks.",
        detail: "Numbers are withheld rather than shown wrong.",
        notes: [
          "Try a different mesh size (mesh.set) and run again; if it repeats, report it with the study file.",
        ],
        badge: "red",
        checks: NOT_TRUSTED_CHECKS,
        vonMises: null,
        displacement: null,
        sf: null,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "green: trusted, details open",
    open: true,
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 5.41 against a target of 2.",
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "amber: caveats, details open",
    open: true,
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 2.31 against a target of 2.",
        badge: "amber",
        checks: CAVEAT_CHECKS,
        sf: 2.31,
        vonMises: 119.4,
        trusted: false,
        singularities: SINGULAR,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "red: not trusted, details open",
    open: true,
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 3.10 against a target of 2.",
        badge: "red",
        sf: 3.1,
        vonMises: 89,
        checks: NOT_TRUSTED_CHECKS,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "pass: every check passes",
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 5.41 against a target of 2.",
      }),
    }),
    open: true,
  }),
  verdict({
    component: "VerdictCard",
    state: "warn: convergence and a singular edge",
    snap: snapshot({
      results: summary({
        outcome: "fails",
        headline: "Fails: safety factor 1.62 against a target of 2.",
        badge: "amber",
        checks: CAVEAT_CHECKS,
        sf: 1.62,
        vonMises: 170.4,
        trusted: false,
        singularities: SINGULAR,
      }),
    }),
    open: true,
  }),
  verdict({
    component: "VerdictCard",
    state: "fail: equilibrium check",
    snap: snapshot({
      results: summary({
        outcome: "fails",
        headline: "Fails: safety factor 1.44 against a target of 2.",
        badge: "red",
        sf: 1.44,
        vonMises: 191.7,
        checks: NOT_TRUSTED_CHECKS,
      }),
    }),
    open: true,
  }),
  verdict({
    component: "VerdictCard",
    state: "fix: use a finer mesh, on the convergence check",
    open: true,
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 2.31 against a target of 2.",
        badge: "amber",
        checks: CAVEAT_CHECKS.filter((c) => c.id !== "singularity"),
        sf: 2.31,
        vonMises: 119.4,
        trusted: false,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "fix: refine here, on a hot spot of unknown cause",
    open: true,
    spotsOpen: true,
    snap: snapshot({
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 2.6 against a target of 2.",
        badge: "amber",
        checks: CAVEAT_CHECKS.filter((c) => c.id !== "convergence"),
        sf: 2.6,
        vonMises: 106.2,
        singularities: UNKNOWN_SPOT,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-failed: last run failed",
    snap: snapshot({
      stale: "Last run failed: the mesher ran out of memory at 2.4 million elements.",
      results: FAIL_SF,
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-cancelled: last run cancelled",
    snap: snapshot({ stale: "Last run was cancelled.", results: FAIL_SF }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-changed: study changed, ready",
    snap: snapshot({
      stale: "The study changed after this run.",
      results: summary({
        outcome: "holds",
        headline: "Holds: safety factor 5.41 against a target of 2.",
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "stale-changed: study changed, blocked",
    snap: snapshot({
      stale: "The study changed after this run.",
      results: FAIL_SF,
      problems: [
        {
          code: "NoLoads",
          severity: "error",
          message: "No loads",
          fix: "Add a force or pressure.",
        },
      ],
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "long place names",
    snap: snapshot({
      limit: { value: 0.25, text: "0.25 mm" },
      target: 2.5,
      results: summary({
        outcome: "fails",
        headline:
          "Fails: displacement 0.3125 mm against a 0.25 mm limit, and safety factor 1.92 against a target of 2.5.",
        detail:
          "Weakest at the inside fillet where the left mounting flange meets the stiffening rib behind hole_mount_rear_left_upper: von Mises 143.7 MPa against a yield strength of 276 MPa.",
        sf: 1.92,
        target: 2.5,
        vonMises: 143.7,
        displacement: 0.3125,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "huge numbers",
    snap: snapshot({
      limit: { value: 1500, text: "1,500 mm" },
      target: 1.5,
      yieldStress: 1_250_000,
      results: summary({
        outcome: "holds",
        headline:
          "Holds: safety factor 1,204 against a target of 1.5, and displacement 1,235 mm within a 1,500 mm limit.",
        sf: 1204.4,
        target: 1.5,
        vonMises: 1038.6,
        displacement: 1234.5678,
        elements: 4_812_377,
      }),
    }),
  }),
  verdict({
    component: "VerdictCard",
    state: "tiny numbers",
    snap: snapshot({
      target: null,
      results: summary({
        outcome: "unchecked",
        headline: "No pass/fail criteria set: minimum safety factor 1,000.",
        sf: 1000,
        target: null,
        vonMises: 0.000_031_2,
        displacement: 0.000_000_874,
        elements: 12,
      }),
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

const busy = (kind: JobKind, stage: RunStage | null, pct: number): RunSnapshot => ({
  state: "busy",
  kind,
  stage,
  pct,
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
}) {
  const [open, setOpen] = useState(props.open ?? false)
  const now = 1_000_000
  const activity = runActivity(
    props.run ?? { state: "idle" },
    null,
    now - (props.elapsed ?? 0) * 1000,
    now,
  )
  return (
    <div className="dock corner-smooth flex h-11 w-fit items-center rounded-full px-1">
      <RunControlView
        problems={props.problems ?? []}
        results={props.results ?? null}
        activity={activity}
        runError={null}
        problemsOpen={open}
        onProblemsOpenChange={setOpen}
        cancelOpen={props.cancelOpen ?? false}
      />
    </div>
  )
}

const fresh = snapshot({ results: FAIL_SF }).results
const stale = snapshot({ results: FAIL_SF, stale: "Last run was cancelled." }).results

const runEntries: GalleryEntry[] = [
  entry({ component: "RunControl", state: "ready", render: () => <Run /> }),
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

export const entries: GalleryEntry[] = [...verdictEntries, ...runEntries]
