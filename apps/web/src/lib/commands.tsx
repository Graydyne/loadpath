import {
  Contrast,
  Grid2x2,
  Keyboard,
  Maximize,
  PanelBottom,
  Pause,
  Play,
  Redo2,
  Save,
  Search,
  SquareDashedMousePointer,
  SunMoon,
  Undo2,
  View,
  XCircle,
} from "lucide-react"
import { useShallow } from "zustand/react/shallow"
import { playAgentSession, type DemoHandle } from "../client/mock/agent-demo"
import {
  AdvisorIcon,
  AnimateIcon,
  BearingIcon,
  CheckStudyIcon,
  ColormapIcon,
  DeformIcon,
  DisplacementIcon,
  ExportIcon,
  FixedIcon,
  ForceIcon,
  GravityIcon,
  HingeIcon,
  LinkCadIcon,
  MaterialIcon,
  MeshControlIcon,
  MeshIcon,
  PressureIcon,
  ProbeIcon,
  RemoteIcon,
  ReportIcon,
  RollerIcon,
  RunIcon,
  SafetyIcon,
  SampleIcon,
  SettingsTargetIcon,
  StepFileIcon,
  VonMisesIcon,
  type Icon,
} from "../components/icons"
import type { LoadKind, StudySnapshot, SupportKind } from "../protocol"
import { setAgentsPaused, useDesktop } from "../state/desktop-store"
import { exec, getClient, pushToast, undoFrom, useSession } from "../state/session-store"
import { useUi, type Plot, type StandardView } from "../state/ui-store"

/** Which command-bar menu a command lives in (SolidWorks CommandManager tabs). */
export type CommandMenu = "study" | "fixtures" | "loads" | "mesh" | "run" | "results" | "report"
import { facesToTokens, type Token } from "./selection"
import { geometryNames } from "./study-view"

/** The bundled sample part, relative to the session's study folder (examples/ in the repo). */
export const SAMPLE_PATH = "l-bracket.step"

/**
 * One registry for every UI command (SolidCraft's CommandSpec shape: id, label, tab, group,
 * icon, shortcut, disabledReason). The ribbon, the ⌘K palette and keyboard shortcuts all
 * read from here, so a command can't exist in one place and be missing from another.
 */
export interface Ctx {
  readonly snap: StudySnapshot | null
  readonly ui: ReturnType<typeof useUi.getState>
  readonly clientKind: "ws" | "mock" | null
}

export interface CommandSpec {
  readonly id: string
  readonly label: string
  /** Ribbon placement; null = palette and shortcuts only. */
  readonly tab: CommandMenu | null
  readonly group: string
  readonly icon: Icon
  readonly shortcut?: string
  readonly keywords?: string
  readonly tooltip?: string
  /** Why the command can't run now, or null when it can. Ask `canRun` rather than testing this. */
  readonly disabledReason?: (c: Ctx) => string | null
  /** For toggles: whether it is on. */
  readonly active?: (c: Ctx) => boolean
  readonly run: (c: Ctx) => void
}

// App-level hooks the shell registers (file picker, navigation).
const app: { openFile: () => void; navigate: (to: "/" | "/report") => void } = {
  openFile: () => {},
  navigate: () => {},
}
export const registerAppActions = (a: typeof app) => Object.assign(app, a)

const needGeometry = (c: Ctx) =>
  c.snap?.geometry.status === "loaded" ? null : "Open a part first."
const needResults = (c: Ctx) => (c.snap?.results ? null : "Run the study to see results.")
const notRunning = (c: Ctx) => (c.snap?.run.state === "busy" ? "A run is in progress." : null)
const both =
  (...fs: ((c: Ctx) => string | null)[]) =>
  (c: Ctx) => {
    for (const f of fs) {
      const r = f(c)
      if (r) return r
    }
    return null
  }

const preselection = (c: Ctx): Token[] => (c.snap ? facesToTokens(c.ui.selection, c.snap) : [])

function openFixture(c: Ctx, kind: SupportKind) {
  c.ui.openEditor({ kind: "fixture", preset: kind }, preselection(c))
}
function openLoad(c: Ctx, kind: LoadKind) {
  c.ui.openEditor({ kind: "load", preset: kind }, kind === "gravity" ? [] : preselection(c))
}
function showPlot(c: Ctx, plot: Plot) {
  c.ui.set({ plot, editor: null })
}

let demo: DemoHandle | null = null

const supportCmd = (
  kind: SupportKind,
  label: string,
  icon: Icon,
  tooltip: string,
): CommandSpec => ({
  id: `fixture.${kind}`,
  label,
  tab: "fixtures",
  group: "Fixtures",
  icon,
  tooltip,
  keywords: "support fixture restraint",
  disabledReason: needGeometry,
  run: (c) => openFixture(c, kind),
})

const loadCmd = (kind: LoadKind, label: string, icon: Icon, tooltip: string): CommandSpec => ({
  id: `load.${kind}`,
  label,
  tab: "loads",
  group: "Loads",
  icon,
  tooltip,
  keywords: "external load",
  disabledReason: needGeometry,
  run: (c) => openLoad(c, kind),
})

const viewCmd = (view: StandardView, label: string, key: string): CommandSpec => ({
  id: `view.${view}`,
  label: `${label} view`,
  tab: null,
  group: "View",
  icon: View,
  shortcut: key,
  run: (c) => c.ui.requestView(view),
})

export const COMMANDS: readonly CommandSpec[] = [
  // Study
  {
    id: "geometry.open",
    label: "Open STEP",
    tab: "study",
    group: "Geometry",
    icon: StepFileIcon,
    shortcut: "mod+o",
    tooltip: "Import a STEP file (geometry.import).",
    keywords: "import file step stp",
    run: () => app.openFile(),
  },
  {
    id: "geometry.sample",
    label: "Sample part",
    tab: "study",
    group: "Geometry",
    icon: SampleIcon,
    tooltip: "Open the L-bracket sample.",
    run: () => void exec({ cmd: "geometry.import", path: SAMPLE_PATH }),
  },
  {
    id: "geometry.solidcraft",
    label: "Link SolidCraft",
    tab: "study",
    group: "Geometry",
    icon: LinkCadIcon,
    tooltip: "Follow a live SolidCraft part; edits there rerun the study here.",
    disabledReason: (c) =>
      c.clientKind === "mock" ? "Needs loadpath serve and a running SolidCraft." : null,
    run: () => void exec({ cmd: "geometry.import", path: "solidcraft://active" }),
  },
  {
    id: "study.material",
    label: "Material",
    tab: "study",
    group: "Setup",
    icon: MaterialIcon,
    keywords: "aluminium steel",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "material" }),
  },
  {
    id: "study.settings",
    label: "Targets",
    tab: "study",
    group: "Setup",
    icon: SettingsTargetIcon,
    tooltip: "Target safety factor and displacement limit.",
    keywords: "study settings safety factor displacement",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "study" }),
  },
  {
    id: "study.check",
    label: "Check",
    tab: "study",
    group: "Check",
    icon: CheckStudyIcon,
    tooltip: "List setup problems and their fixes.",
    disabledReason: needGeometry,
    run: (c) => {
      void exec({ cmd: "study.check" })
      c.ui.set({ problemsOpen: true })
    },
  },

  // Fixtures
  supportCmd(
    "fixed",
    "Fixed Geometry",
    FixedIcon,
    "Hold the faces still: no movement in any direction.",
  ),
  supportCmd(
    "sliding",
    "Roller/Slider",
    RollerIcon,
    "Let the faces slide in their plane; no movement through them.",
  ),
  supportCmd(
    "pinned",
    "Fixed Hinge",
    HingeIcon,
    "Pin a cylindrical face: it can turn about its axis only.",
  ),
  {
    id: "fixture.advisor",
    label: "Fixtures Advisor",
    tab: "fixtures",
    group: "Advisor",
    icon: AdvisorIcon,
    tooltip: "Suggests fixtures: bolt holes are usually fixed.",
    disabledReason: needGeometry,
    run: (c) => {
      const snap = c.snap
      if (!snap) return
      const names = geometryNames(snap)
      const named = names.find((n) => n.source === "selection" && /mount|bolt/i.test(n.name))
      const features = snap.geometry.status === "loaded" ? snap.geometry.features : []
      const holes = names.filter((n) => n.source === "feature" && /^hole\d+$/.test(n.name))
      const d = (n: (typeof holes)[number]) => {
        const f = features.find((x) => x.name === n.name)
        return f !== undefined && f.kind !== "planar" ? f.diameter : 0
      }
      const smallest = Math.min(...holes.map(d))
      const pick: Token[] = named
        ? [{ kind: "name", name: `${named.name}[*]`, faces: named.faces }]
        : holes
            .filter((h) => d(h) === smallest)
            .map((h) => ({ kind: "name", name: h.name, faces: h.faces }))
      c.ui.openEditor({ kind: "fixture", preset: "fixed" }, pick)
    },
  },

  // External loads
  loadCmd("force", "Force", ForceIcon, "A force spread over the faces."),
  loadCmd("pressure", "Pressure", PressureIcon, "A pressure normal to the faces."),
  loadCmd("gravity", "Gravity", GravityIcon, "The part's own weight."),
  loadCmd("bearing", "Bearing Load", BearingIcon, "A pin or bolt pushing on a hole."),
  loadCmd("remote", "Remote Load", RemoteIcon, "A force acting at a point off the part."),
  {
    id: "load.advisor",
    label: "External Loads Advisor",
    tab: "loads",
    group: "Advisor",
    icon: AdvisorIcon,
    tooltip: "Suggests where a load usually goes: the hole farthest from the fixtures.",
    disabledReason: needGeometry,
    run: (c) => {
      const snap = c.snap
      const hole = snap ? geometryNames(snap).find((n) => n.name === "hole3") : undefined
      c.ui.openEditor(
        { kind: "load", preset: "force" },
        hole ? [{ kind: "name", name: hole.name, faces: hole.faces }] : [],
      )
    },
  },

  // Mesh
  {
    id: "mesh.settings",
    label: "Mesh",
    tab: "mesh",
    group: "Mesh",
    icon: MeshIcon,
    tooltip: "Element size, from coarse to fine.",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "mesh" }),
  },
  {
    id: "mesh.control",
    label: "Mesh Control",
    tab: "mesh",
    group: "Mesh",
    icon: MeshControlIcon,
    tooltip: "Smaller elements on chosen faces.",
    keywords: "refine local",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "refine" }, preselection(c)),
  },
  {
    id: "view.mesh",
    label: "Show Mesh",
    tab: "mesh",
    group: "Display",
    icon: Grid2x2,
    shortcut: "m",
    tooltip: "Draw element edges on the result surface.",
    disabledReason: needResults,
    active: (c) => c.ui.meshView,
    run: (c) => c.ui.set({ meshView: !c.ui.meshView, plot: c.ui.plot ?? "vonMises" }),
  },

  // Run
  {
    id: "study.run",
    label: "Run",
    tab: "run",
    group: "Solve",
    icon: RunIcon,
    shortcut: "mod+r",
    tooltip: "Mesh, solve and check the result.",
    keywords: "solve analyse",
    disabledReason: both(needGeometry, notRunning, (c) => {
      const n = c.snap?.problems.filter((p) => p.severity === "error").length ?? 0
      return n > 0 ? `${n} problem${n === 1 ? "" : "s"} to fix first.` : null
    }),
    run: () => void exec({ cmd: "study.run" }),
  },
  {
    id: "run.problems",
    label: "Problems",
    tab: "run",
    group: "Solve",
    icon: CheckStudyIcon,
    tooltip: "Setup problems with fixes.",
    disabledReason: needGeometry,
    run: (c) => c.ui.set({ problemsOpen: true }),
  },

  // Results
  {
    id: "plot.stress",
    label: "Stress",
    tab: "results",
    group: "Plots",
    icon: VonMisesIcon,
    tooltip: "von Mises stress (Stress1).",
    keywords: "von mises",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "vonMises",
    run: (c) => showPlot(c, "vonMises"),
  },
  {
    id: "plot.displacement",
    label: "Displacement",
    tab: "results",
    group: "Plots",
    icon: DisplacementIcon,
    tooltip: "Resultant displacement (Displacement1).",
    keywords: "deflection ures",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "displacement",
    run: (c) => showPlot(c, "displacement"),
  },
  {
    id: "plot.fos",
    label: "Factor of Safety",
    tab: "results",
    group: "Plots",
    icon: SafetyIcon,
    tooltip: "Yield strength ÷ von Mises (Factor of Safety1).",
    keywords: "fos safety",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "safetyFactor",
    run: (c) => showPlot(c, "safetyFactor"),
  },
  {
    id: "results.deformed",
    label: "Deformed",
    tab: "results",
    group: "Display",
    icon: DeformIcon,
    shortcut: "d",
    tooltip: "Draw the deformed shape (auto scale).",
    disabledReason: needResults,
    active: (c) => c.ui.deformed,
    run: (c) => c.ui.set({ deformed: !c.ui.deformed }),
  },
  {
    id: "results.animate",
    label: "Animate",
    tab: "results",
    group: "Display",
    icon: AnimateIcon,
    shortcut: "a",
    tooltip: "Loop between undeformed and deformed.",
    disabledReason: needResults,
    active: (c) => c.ui.animate,
    run: (c) => c.ui.set({ animate: !c.ui.animate, deformed: true }),
  },
  {
    id: "results.probe",
    label: "Probe",
    tab: "results",
    group: "Inspect",
    icon: ProbeIcon,
    shortcut: "p",
    tooltip: "Click the part to read the value there.",
    disabledReason: needResults,
    active: (c) => c.ui.probeMode,
    run: (c) => c.ui.set({ probeMode: !c.ui.probeMode, editor: null }),
  },
  {
    id: "results.clearProbes",
    label: "Clear Probes",
    tab: "results",
    group: "Inspect",
    icon: XCircle,
    disabledReason: (c) => (c.ui.probes.length > 0 ? null : "No probes to clear."),
    run: (c) => c.ui.set({ probes: [] }),
  },
  {
    id: "results.turbo",
    label: "Turbo",
    tab: "results",
    group: "Legend",
    icon: ColormapIcon,
    tooltip: "Switch the colour map between rainbow and turbo.",
    keywords: "colormap rainbow",
    disabledReason: needResults,
    active: (c) => c.ui.colormap === "turbo",
    run: (c) => c.ui.set({ colormap: c.ui.colormap === "turbo" ? "rainbow" : "turbo" }),
  },
  {
    id: "results.banded",
    label: "Banded",
    tab: "results",
    group: "Legend",
    icon: Contrast,
    tooltip: "Discrete colour bands instead of a smooth contour.",
    disabledReason: needResults,
    active: (c) => c.ui.banded,
    run: (c) => c.ui.set({ banded: !c.ui.banded }),
  },

  // Report
  {
    id: "report.open",
    label: "Report",
    tab: "report",
    group: "Report",
    icon: ReportIcon,
    tooltip: "One-page report: setup, who set it up, verdict.",
    disabledReason: needResults,
    run: () => app.navigate("/report"),
  },
  {
    id: "report.export",
    label: "Export",
    tab: "report",
    group: "Report",
    icon: ExportIcon,
    tooltip: "Print or save the report as PDF.",
    disabledReason: needResults,
    run: () => app.navigate("/report"),
  },
  {
    id: "study.save",
    label: "Save Study",
    tab: "report",
    group: "File",
    icon: Save,
    shortcut: "mod+s",
    disabledReason: needGeometry,
    run: async () => {
      const r = await exec({ cmd: "study.save" })
      if (r.ok)
        pushToast({
          tone: "info",
          message: `Saved ${(r.value as { path?: string }).path ?? "the study"}.`,
        })
    },
  },

  // Palette and shortcuts only
  {
    id: "edit.undo",
    label: "Undo",
    tab: null,
    group: "Edit",
    icon: Undo2,
    shortcut: "mod+z",
    disabledReason: (c) => (c.snap?.canUndo === true ? null : "Nothing to undo."),
    run: () => void exec({ cmd: "history.undo" }),
  },
  {
    id: "edit.redo",
    label: "Redo",
    tab: null,
    group: "Edit",
    icon: Redo2,
    shortcut: "mod+shift+z",
    disabledReason: (c) => (c.snap?.canRedo === true ? null : "Nothing to redo."),
    run: () => void exec({ cmd: "history.redo" }),
  },
  {
    id: "app.palette",
    label: "Search commands",
    tab: null,
    group: "App",
    icon: Search,
    shortcut: "mod+k",
    run: (c) => c.ui.set({ paletteOpen: !c.ui.paletteOpen }),
  },
  {
    id: "view.fit",
    label: "Fit view",
    tab: null,
    group: "View",
    icon: Maximize,
    shortcut: "f",
    run: (c) => c.ui.requestView("fit"),
  },
  viewCmd("front", "Front", "1"),
  viewCmd("back", "Back", "2"),
  viewCmd("left", "Left", "3"),
  viewCmd("right", "Right", "4"),
  viewCmd("top", "Top", "5"),
  viewCmd("bottom", "Bottom", "6"),
  viewCmd("iso", "Isometric", "7"),
  {
    id: "view.edges",
    label: "Feature edges",
    tab: null,
    group: "View",
    icon: SquareDashedMousePointer,
    active: (c) => c.ui.edges,
    run: (c) => c.ui.set({ edges: !c.ui.edges }),
  },
  {
    id: "app.theme",
    label: "Switch theme",
    tab: null,
    group: "App",
    icon: SunMoon,
    keywords: "dark light",
    run: (c) => c.ui.set({ theme: c.ui.theme === "dark" ? "light" : "dark" }),
  },
  {
    id: "app.dock",
    label: "Show or hide Activity",
    tab: null,
    group: "App",
    icon: PanelBottom,
    shortcut: "mod+j",
    run: (c) => c.ui.set({ activityOpen: !c.ui.activityOpen }),
  },
  {
    id: "agents.pause",
    label: "Pause agents",
    tab: null,
    group: "Agents",
    icon: Pause,
    keywords: "stop claude",
    disabledReason: () =>
      useDesktop.getState().agentAccess?.enabled === true
        ? null
        : "Pausing agents needs the desktop app with Let AI agents connect on.",
    active: () => useDesktop.getState().agentAccess?.paused ?? false,
    run: () => void setAgentsPaused(!(useDesktop.getState().agentAccess?.paused ?? false)),
  },
  {
    id: "demo.agent",
    label: "Play agent session",
    tab: null,
    group: "Demo",
    icon: Play,
    keywords: "claude demo watch",
    disabledReason: (c) => (c.clientKind === "mock" ? null : "Only in the sample session."),
    run: () => startAgentDemo(),
  },
  {
    id: "app.shortcuts",
    label: "Keyboard shortcuts",
    tab: null,
    group: "App",
    icon: Keyboard,
    run: (c) => c.ui.set({ paletteOpen: true }),
  },
]

/** Start the scripted agent session (mock only), resetting the study to just the part first. */
export async function startAgentDemo() {
  const client = getClient()
  if (!client || client.kind !== "mock") return
  demo?.stop()
  const snap = useSession.getState().snapshot
  const first = snap?.history[0]
  if (first !== undefined) await undoFrom(first.id)
  await exec({ cmd: "geometry.import", path: SAMPLE_PATH }, { quiet: true })
  useUi.getState().set({ plot: "vonMises", editor: null, probes: [] })
  demo = playAgentSession(client, (m) => pushToast({ tone: "error", message: m }))
}

export function commandContext(): Ctx {
  return {
    snap: useSession.getState().snapshot,
    ui: useUi.getState(),
    clientKind: useSession.getState().clientKind,
  }
}

export function runCommand(id: string) {
  const cmd = COMMANDS.find((c) => c.id === id)
  if (!cmd) return
  const ctx = commandContext()
  if (canRun(cmd, ctx)) cmd.run(ctx)
}

/** Whether a command can run now. The one place that reads `disabledReason` as a boolean. */
export const canRun = (cmd: CommandSpec, c: Ctx): boolean =>
  (cmd.disabledReason?.(c) ?? null) === null

/** Match a keyboard event against command shortcuts. */
export function matchShortcut(e: KeyboardEvent): CommandSpec | undefined {
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  return COMMANDS.find((c) => {
    if (!c.shortcut) return false
    const parts = c.shortcut.split("+")
    const k = parts[parts.length - 1]
    return (
      k === key &&
      parts.includes("mod") === mod &&
      parts.includes("shift") === e.shiftKey &&
      parts.includes("alt") === e.altKey
    )
  })
}

/**
 * Subscribe a component to everything a command's disabled reason and active state can read, except
 * pointer hover state, which changes on every mouse move.
 */
export function useCommandContext(): Ctx {
  const snap = useSession((s) => s.snapshot)
  const clientKind = useSession((s) => s.clientKind)
  const ui = useUi(
    useShallow((s) => {
      const { hoverFace: _h, previewFaces: _p, ...rest } = s
      return rest
    }),
  ) as Ctx["ui"]
  return { snap, ui, clientKind }
}
