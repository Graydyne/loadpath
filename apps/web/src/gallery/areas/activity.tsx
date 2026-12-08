import { useState, type ReactNode } from "react"
import { progressOf, type Author, type CommandJson, type RunStage } from "@loadpath/contracts"
import { ActivityFeed } from "@/components/activity/ActivityFeed"
import { RunControlView, runActivity } from "@/components/shell/RunControl"
import { TitleBar } from "@/components/shell/TitleBar"
import { RunSteps, TrustSteps } from "@/components/verdict/Steps"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import { SERVER_CAPABILITIES } from "@/client/ws-client"
import { activityItems } from "@/lib/activity"
import { runSteps } from "@/lib/tool-rows"
import { verdictView } from "@/lib/verdict"
import type { ExecError } from "@/protocol/rpc"
import { personActed, refresh, useSession } from "@/state/session-store"
import { useTabs } from "@/state/tabs-store"
import {
  EQUILIBRIUM_FAIL,
  type Check,
  SPOTS,
  checksWith,
  convergenceWarn,
  criteriaOf,
  singularityWarn,
  snapshotFixture,
  summaryFixture,
} from "../fixtures"
import { BRACKET_SETUP, mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/*
 * What an agent does, as the app shows it: the Activity feed's tool rows (empty, a few, a failure,
 * one opened, a run going, long names and many rows), the run's stages and the verdict's trust
 * checks as steps, and the title bar's working agent with Stop.
 */

const CLAUDE: Author = { kind: "agent", name: "Claude Code" }
const MINUTE = 60_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

const ROOT_HOLES: CommandJson = {
  cmd: "selection.name",
  name: "root bolt holes",
  target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
}
const FEW: readonly CommandJson[] = [
  ROOT_HOLES,
  { cmd: "support.add", kind: "fixed", target: "root bolt holes" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "147 N", direction: "-Z" },
  { cmd: "study.set", targetSafetyFactor: 2 },
]

const LONG_NAME =
  "root bolt holes on the lower mounting flange, inboard row, revision C drawing 4471"
const LONG: readonly CommandJson[] = [
  { ...ROOT_HOLES, name: LONG_NAME },
  { cmd: "support.add", kind: "fixed", target: LONG_NAME },
]

const MESH_FAILED: ExecError = {
  code: "MeshingFailed",
  retry: "safe",
  message:
    "The mesher could not mesh the 0.2 mm fillet on the top of the base, next to the left hole.",
  fix: "Refine the mesh on that fillet, or remove it in the part.",
}

interface FeedSeed {
  /** Commands the agent sends after the person's setup. */
  readonly agent?: readonly CommandJson[]
  /** The agent runs the study after its commands. */
  readonly run?: boolean
  /** The agent's run failed, with this reason. */
  readonly failed?: ExecError
  /** The agent's run is going, at this stage. */
  readonly going?: RunStage
  /** No study set up: nobody has done anything yet. */
  readonly empty?: boolean
}

async function seedFeed(o: FeedSeed) {
  useTabs.setState({ view: null })
  const client = await mockStudy({ commands: o.empty ? [] : BRACKET_SETUP })
  for (const cmd of o.agent ?? []) await client.execute(cmd, CLAUDE)
  if (o.run) await client.execute({ cmd: "study.run" }, CLAUDE)
  await refresh()
  // The agent's rows are on screen at once, as they are after its playback.
  personActed()
  useSession.setState((s) => ({
    status: { state: "connected", url: "ws://127.0.0.1:7600/" },
    capabilities: SERVER_CAPABILITIES,
    agentFocus: null,
    activity: o.failed
      ? [
          ...s.activity,
          { kind: "run-failed", id: "f-gallery", at: ago(0), by: CLAUDE, error: o.failed },
        ]
      : s.activity,
  }))
  const snap = useSession.getState().snapshot
  if (snap === null) return
  const progress = o.going ? progressOf(o.going, 0.41) : null
  useSession.setState({
    snapshot: {
      ...snap,
      history: snap.history.map((h, i) => ({ ...h, at: ago((snap.history.length - i) * MINUTE) })),
      agents: { paused: false, connected: [{ name: CLAUDE.name, since: ago(60 * MINUTE) }] },
      ...(progress
        ? { run: { state: "busy", kind: "run", progress, startedAt: ago(MINUTE) } }
        : {}),
    },
    agentWorking: progress !== null,
    ...(progress
      ? {
          run: {
            state: "running",
            progress: { progress, at: Date.now() },
            startedAt: Date.now() - MINUTE,
            by: CLAUDE,
          },
        }
      : {}),
  })
}

/** The open feed as the right column shows it, its newest change or failure opened when asked. */
function Feed({ open }: { open?: "change" | "failure" }) {
  const snap = useSession((s) => s.snapshot)
  const events = useSession((s) => s.activity)
  if (snap === null) return null
  const openRow =
    open === "change" ? (snap.history.at(-1)?.id ?? null) : open === "failure" ? "f-gallery" : null
  return (
    <section
      aria-label="Activity"
      className="dock corner-smooth flex max-h-full min-h-0 w-full flex-col overflow-hidden rounded-xl"
    >
      <ActivityFeed
        snap={snap}
        entries={activityItems(snap.history, events)}
        onClose={() => undefined}
        openRow={openRow}
      />
    </section>
  )
}

/** A stage for floating chrome: the model's canvas colour, the dock at the right column's width. */
function Stage({ h, children }: { h: number; children: ReactNode }) {
  return (
    <div
      className="viewport-bg relative overflow-hidden rounded-lg text-foreground ring-1 ring-line"
      style={{ height: h }}
    >
      <div className="absolute top-3 right-3 bottom-3 flex w-[336px] flex-col justify-end">
        {children}
      </div>
    </div>
  )
}

/*
 * Helpers take `component` and `state` as literals from each call, so test/gallery-coverage.test.ts
 * (which reads the literals) sees every entry.
 */
interface Named<C extends string> {
  readonly id: string
  readonly component: C
  readonly state: string
}

const feed = (
  e: Named<"ActivityFeed">,
  s: FeedSeed,
  { h = 420, open }: { h?: number; open?: "change" | "failure" } = {},
): GalleryEntry => ({
  ...e,
  id: `feed-${e.id}`,
  area: "activity",
  width: 560,
  render: () => (
    <Seeded setup={() => seedFeed(s)}>
      <Stage h={h}>
        <Feed {...(open ? { open } : {})} />
      </Stage>
    </Seeded>
  ),
})

/** Many agent changes: more than the feed lists, so the oldest are left to the history. */
const MANY: readonly CommandJson[] = Array.from({ length: 140 }, (_, i) => ({
  cmd: "study.set",
  targetSafetyFactor: Math.round((1.5 + i * 0.01) * 100) / 100,
}))

const summary = (checks: readonly Check[]) =>
  summaryFixture({
    criteria: criteriaOf(2),
    vonMises: 54.31,
    displacement: 0.0886,
    checks: checksWith(...checks),
  })

/** The trust checks as steps alone, at the verdict card's width. */
function Trust({ checks }: { checks: readonly Check[] }) {
  const v = verdictView(summary(checks))
  return (
    <div className="dock corner-smooth w-[336px] rounded-xl px-4 py-3">
      <TrustSteps checks={v.checks} mesh={v.mesh} />
    </div>
  )
}

/** The verdict card with "Trusted ›" (or its caveats) opened onto the trust steps. */
function OpenVerdict({ checks }: { checks: readonly Check[] }) {
  const [open, setOpen] = useState(true)
  const snap = snapshotFixture({ criteria: criteriaOf(2), results: summary(checks) })
  return (
    <div className="dock corner-smooth flex max-h-[900px] w-[336px] flex-col overflow-hidden rounded-xl">
      <VerdictPanel snap={snap} open={open} onOpenChange={setOpen} canFillet />
    </div>
  )
}

/** The Run control while a run goes, its stages opened from the progress line. */
function RunGoing({ stage }: { stage: RunStage }) {
  const progress = progressOf(stage, 0.41)
  const now = 1_000_000
  const activity = runActivity(
    { state: "busy", kind: "run", progress, startedAt: new Date(now).toISOString() },
    { state: "running", progress: { progress, at: now }, startedAt: now - 40_000, by: CLAUDE },
  )
  return (
    <div style={{ height: 260 }} className="flex items-end justify-center">
      <div className="dock corner-smooth flex h-11 w-fit items-center rounded-full px-1">
        <RunControlView
          problems={[]}
          results={null}
          activity={activity}
          runError={null}
          problemsOpen={false}
          onProblemsOpenChange={() => undefined}
          stepsOpen
        />
      </div>
    </div>
  )
}

const titleBar = (e: Named<"TitleBar">, s: FeedSeed, stopOpen = false): GalleryEntry => ({
  ...e,
  id: `titlebar-${e.id}`,
  area: "activity",
  width: 1200,
  render: () => (
    <Seeded setup={() => seedFeed(s)}>
      <div style={{ height: stopOpen ? 220 : undefined }}>
        <div className="relative overflow-hidden rounded-lg bg-background text-foreground ring-1 ring-line">
          <TitleBar stopOpen={stopOpen} />
        </div>
      </div>
    </Seeded>
  ),
})

export const entries: readonly GalleryEntry[] = [
  // The feed's tool rows
  feed(
    { id: "empty", component: "ActivityFeed", state: "empty: nothing done yet" },
    { empty: true },
    { h: 160 },
  ),
  feed({ id: "few", component: "ActivityFeed", state: "a few rows" }, { agent: FEW, run: true }),
  feed(
    { id: "failed", component: "ActivityFeed", state: "a failed row says why" },
    { agent: FEW, failed: MESH_FAILED },
  ),
  feed(
    { id: "expanded", component: "ActivityFeed", state: "a row opened onto its call" },
    { agent: FEW },
    { h: 480, open: "change" },
  ),
  feed(
    { id: "failed-expanded", component: "ActivityFeed", state: "a failed row opened" },
    { agent: FEW, failed: MESH_FAILED },
    { h: 480, open: "failure" },
  ),
  feed(
    { id: "running", component: "ActivityFeed", state: "an agent's run going, its stages open" },
    { agent: FEW, going: "solving" },
    { h: 480 },
  ),
  feed(
    { id: "long-names", component: "ActivityFeed", state: "worst case: long target names" },
    { agent: LONG },
    { h: 480, open: "change" },
  ),
  feed(
    { id: "many", component: "ActivityFeed", state: "worst case: more rows than it lists" },
    { agent: MANY },
    { h: 520 },
  ),

  // Steps
  {
    id: "steps-run-meshing",
    area: "activity",
    component: "Steps",
    state: "run stages: meshing",
    width: 320,
    render: () => (
      <div className="dock corner-smooth w-56 rounded-xl p-3">
        <RunSteps steps={runSteps(progressOf("meshing", 0.2))} />
      </div>
    ),
  },
  {
    id: "steps-run-checking",
    area: "activity",
    component: "Steps",
    state: "run stages: checking sharp edges",
    width: 320,
    render: () => (
      <div className="dock corner-smooth w-56 rounded-xl p-3">
        <RunSteps steps={runSteps(progressOf("checking-singularities", 0.6))} />
      </div>
    ),
  },
  {
    id: "steps-trust-all-pass",
    area: "activity",
    component: "Steps",
    state: "trust checks: every check passed, closed",
    width: 400,
    render: () => <Trust checks={[]} />,
  },
  {
    id: "steps-trust-caveats",
    area: "activity",
    component: "Steps",
    state: "trust checks: warnings and a failure open",
    width: 400,
    render: () => (
      <Trust
        checks={[singularityWarn(SPOTS.slice(0, 1)), convergenceWarn(6.2), EQUILIBRIUM_FAIL]}
      />
    ),
  },
  {
    id: "verdict-trusted-open",
    area: "activity",
    component: "VerdictCard",
    state: "green: Trusted opened onto its steps",
    width: 400,
    render: () => <OpenVerdict checks={[]} />,
  },
  {
    id: "verdict-not-trusted-open",
    area: "activity",
    component: "VerdictCard",
    state: "red: Not trusted opened onto its steps",
    width: 400,
    render: () => <OpenVerdict checks={[EQUILIBRIUM_FAIL]} />,
  },
  {
    id: "runcontrol-stages-open",
    area: "activity",
    component: "RunControl",
    state: "solving: stages opened from the progress",
    width: 480,
    render: () => <RunGoing stage="solving" />,
  },

  // The title bar's working agent
  titleBar(
    { id: "agent-run-stop", component: "TitleBar", state: "agent working on a run, with Stop" },
    { agent: FEW, going: "solving" },
  ),
  titleBar(
    { id: "agent-run-stop-asks", component: "TitleBar", state: "Stop asks before cancelling" },
    { agent: FEW, going: "solving" },
    true,
  ),
]
