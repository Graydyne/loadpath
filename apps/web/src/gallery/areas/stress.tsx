import {
  errorReply,
  loadpathError,
  progressOf,
  type Author,
  type CommandJson,
} from "@loadpath/contracts"
import { STALE_CHANGED } from "@loadpath/study"
import type { StudySnapshot } from "@loadpath/contracts"
import { VerdictPanel } from "@/components/verdict/VerdictCard"
import { Workspace } from "@/components/shell/Workspace"
import { SERVER_CAPABILITIES } from "@/client/ws-client"
import { personActed, refresh, useSession } from "@/state/session-store"
import { useUi } from "@/state/ui-store"
import { criteriaOf, snapshotFixture, summaryFixture } from "../fixtures"
import { mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/*
 * The worst realistic study: the names engineers and agents really type (a PLM file name with no
 * spaces, set names the selector grammar allows at any length, item names with dimensions and
 * standards in them), many fixtures and loads, five- and seven-digit values, and a long agent
 * name. Every whole-workspace entry renders the same study at the desktop window's minimum
 * (960 x 600), a laptop and a 2560 px display, at rest, running and failed, so a layout that only
 * held for "l-bracket.step, Fixed-1, Force-1" fails here first.
 */

const YOU: Author = { kind: "human", name: "You" }
const AGENT: Author = { kind: "agent", name: "Claude Code (Aleksandra's MacBook Pro)" }

/** A PLM export name: underscores, no spaces, so the browser finds no place to break it. */
export const WORST_PART =
  "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC_FINAL_for-FEA_2026-11-28.step"

/** Set names the grammar allows ([A-Za-z][A-Za-z0-9_.-]*): long, one unbreakable word each. */
const SETS = {
  mount: "holes.mount.base_flange.counterbored_M8x1.25",
  slot: "faces.adjustment_slot.inner_walls_both_sides",
} as const

const name = (n: string) => ({ name: n })
const FIXED_NAME =
  "Fixed Geometry-1 (-Mounting holes, base flange, both sides, per drawing 4471-02 note 7-)"
const BOLT_NAME = "Bolt preload M8 × 1.25 class 8.8, all four mounting holes, torqued to 25 N·m"

export const WORST_SETUP: readonly CommandJson[] = [
  { cmd: "geometry.import", path: WORST_PART },
  {
    cmd: "material.assign",
    custom: {
      name: "Aluminium 6061-T6 (customer spec AMS 4027, plate, 12.7 mm)",
      E: "68.9 GPa",
      nu: 0.33,
      density: "2.7 g/cm^3",
      yield: "276 MPa",
    },
  },
  {
    cmd: "selection.name",
    name: SETS.mount,
    target: { query: { kind: "hole", diameter: "8 mm ± 0.5 mm" } },
  },
  { cmd: "selection.name", name: SETS.slot, target: "face.-X" },
  {
    cmd: "support.add",
    kind: "fixed",
    target: SETS.mount,
    ...name(FIXED_NAME),
  },
  { cmd: "support.add", kind: "sliding", target: SETS.slot, ...name("Roller/Slider-2") },
  { cmd: "support.add", kind: "sliding", target: "face.top", ...name("R") },
  {
    cmd: "load.add",
    kind: "force",
    target: "hole3",
    value: "1250000 N",
    direction: "-Z",
    ...name(BOLT_NAME),
  },
  { cmd: "load.add", kind: "pressure", target: "face.top", value: "350 MPa" },
  { cmd: "load.add", kind: "pressure", target: SETS.slot, value: "0.25 MPa", ...name("Wind") },
  { cmd: "load.add", kind: "force", target: "face.-X", value: "12 N", direction: "+X" },
  { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "1 N", direction: "+Y" },
  { cmd: "study.set", targetSafetyFactor: 2 },
]

interface Stress {
  readonly run?: boolean
  readonly state?: "running" | "failed"
  /** After seeding: open an editor or the activity feed, as a click would. */
  readonly after?: () => void
}

/** The id of the item this name labels in the seeded study. */
const itemNamed = (label: string): string => {
  const it = useSession.getState().snapshot?.items.find((i) => i.name === label)
  if (!it) throw new Error(`stress seed: no item named ${label}`)
  return it.id
}

async function seedWorst(o: Stress) {
  const client = await mockStudy({ commands: [], run: false })
  for (const [i, c] of WORST_SETUP.entries()) {
    // Agents and people both set this study up: every author glyph is on screen.
    const r = await client.execute(c, i % 3 === 1 ? AGENT : YOU)
    if (!r.ok) console.error(`stress seed: ${c.cmd} refused: ${JSON.stringify(r.error)}`)
  }
  if (o.run) await client.execute({ cmd: "study.run" }, YOU)
  await refresh()
  // The agent's rows are on screen at once, as they are after its playback.
  personActed()
  useSession.setState({
    status: { state: "connected", url: "ws://127.0.0.1:7600/" },
    capabilities: SERVER_CAPABILITIES,
  })
  const snap = useSession.getState().snapshot
  if (o.state === "running" && snap) {
    useSession.setState({
      snapshot: {
        ...snap,
        run: {
          state: "busy",
          kind: "run",
          progress: progressOf("solving", 0.41),
          startedAt: new Date().toISOString(),
        },
      },
      run: {
        state: "running",
        progress: { progress: progressOf("solving", 0.41), at: Date.now() },
        startedAt: Date.now() - 95_000,
        by: AGENT,
      },
    })
  }
  if (o.state === "failed")
    useSession.setState({
      run: {
        state: "failed",
        error: errorReply(
          loadpathError(
            "SolverFailed",
            `CalculiX stopped: the stiffness matrix is singular at node 184,233 on ${SETS.mount}.`,
            `Add a fixture that holds ${SETS.slot} along X, or check that every body is held.`,
          ),
        ),
      },
    })
  o.after?.()
}

const workspace = (
  id: string,
  state: string,
  width: number,
  height: number,
  o: Stress,
): GalleryEntry => ({
  id: `stress-workspace-${id}`,
  area: "chrome",
  component: "Workspace",
  state: `worst-case names and values: ${state}`,
  width,
  render: () => (
    <Seeded setup={() => seedWorst(o)}>
      <div
        className="overflow-hidden rounded-lg ring-1 ring-line [&>div]:h-full"
        style={{ height }}
      >
        <Workspace />
      </div>
    </Seeded>
  ),
})

/**
 * One result as it goes fresh, out of date, then out of date with a rerun going (what an agent's
 * edit and run do to the card with nobody touching it). Each card is one `data-stable-slot`: the
 * headline and the actions must keep their places, or `stable-slot` fails.
 */
function VerdictStates() {
  const summary = summaryFixture({
    criteria: criteriaOf(2),
    vonMises: 177.4,
    displacement: 0.75,
  })
  const states: readonly [StudySnapshot, boolean][] = [
    [snapshotFixture({ criteria: criteriaOf(2), results: summary }), false],
    [snapshotFixture({ criteria: criteriaOf(2), results: summary, stale: STALE_CHANGED }), false],
    [snapshotFixture({ criteria: criteriaOf(2), results: summary, stale: STALE_CHANGED }), true],
  ]
  return (
    <div className="flex items-start gap-3">
      {states.map(([snap, running], i) => (
        <div key={i} className="dock corner-smooth flex w-[336px] flex-col rounded-xl">
          <VerdictPanel
            snap={snap}
            open={false}
            onOpenChange={() => undefined}
            canFillet
            running={running}
          />
        </div>
      ))}
    </div>
  )
}

export const entries: readonly GalleryEntry[] = [
  {
    id: "stress-verdict-goes-stale-one-slot",
    area: "verdict-run",
    component: "VerdictCard",
    state: "fresh, out of date, rerun going: headline and actions keep their places",
    width: 1040,
    render: () => <VerdictStates />,
  },
  workspace("setup-min", "set up, desktop minimum window 960 x 600", 960, 600, {}),
  workspace("solved-min", "solved, desktop minimum window 960 x 600", 960, 600, { run: true }),
  workspace("solved-laptop", "solved, 1280 x 800", 1280, 800, { run: true }),
  workspace("solved-wide", "solved, 2560 x 1300", 2560, 1300, { run: true }),
  workspace("running-min", "agent run at 41%, 960 x 600", 960, 600, { state: "running" }),
  workspace("failed-min", "run failed, 960 x 600", 960, 600, { state: "failed" }),
  workspace("edit-fixture-min", "editing the long-named fixture, 960 x 600", 960, 600, {
    run: true,
    after: () =>
      useUi.getState().openEditor({ kind: "fixture", target: { edit: itemNamed(FIXED_NAME) } }),
  }),
  workspace("edit-load-min", "editing the 1,250,000 N bolt preload, 960 x 600", 960, 600, {
    after: () =>
      useUi.getState().openEditor({ kind: "load", target: { edit: itemNamed(BOLT_NAME) } }),
  }),
  workspace("edit-material-min", "editing the long custom material, 960 x 600", 960, 600, {
    after: () => useUi.getState().openEditor({ kind: "material" }),
  }),
  workspace("activity-min", "activity feed open, 960 x 600", 960, 600, {
    run: true,
    after: () => useUi.setState({ activityOpen: true }),
  }),
  // Too narrow for the docks side by side: the open panel stacks under the tree.
  workspace("solved-narrow", "solved, a narrow window 440 x 800", 440, 800, { run: true }),
  workspace("edit-material-narrow", "editing the material, 440 x 800", 440, 800, {
    after: () => useUi.getState().openEditor({ kind: "material" }),
  }),
]
