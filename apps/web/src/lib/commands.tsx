import { Result } from "effect"
import type { CurrentJob } from "../state/run"
import {
  LOAD_KINDS,
  plural,
  SUPPORT_KINDS,
  type CommandClient,
  type CommandJson,
} from "@loadpath/contracts"
import { REFINE_TITLE, suggestTargets } from "@loadpath/study"
import type { IconName } from "../components/icon"
import type { ClientCapabilities } from "../client/session-client"
import type { ExecResult } from "../protocol/rpc"
import type { LoadKind, StudySnapshot, SupportKind } from "../protocol"
import type { StandardView, useUi } from "../state/ui-store"
import { LOAD_UI, SUPPORT_UI } from "./item-kinds"
import { facesToTokens, selectorToTokens, type Token } from "./selection"

/** Which command-bar menu a command lives in (SolidWorks CommandManager tabs). */
export type CommandMenu = "study" | "fixtures" | "loads" | "mesh" | "run" | "results" | "report"

/** The bundled sample part, relative to the session's study folder (examples/ in the repo). */
export const SAMPLE_PATH = "l-bracket.step"

/** What the app shell does for commands that leave the study: files, routes, the demo. */
export interface AppActions {
  readonly openFile: () => void
  readonly navigate: (to: "/" | "/report") => void
  readonly playAgentDemo: () => void
}

/**
 * One registry for every UI command (SolidCraft's CommandSpec shape: id, label, tab, group,
 * icon, shortcut, disabledReason). The ribbon, the ⌘K palette and keyboard shortcuts all
 * read from here, so a command can't exist in one place and be missing from another. Commands
 * reach the session and the shell only through `Ctx` (components/shell/command-context.ts builds
 * it), so this registry imports no store.
 */
export interface Ctx {
  readonly snap: StudySnapshot | null
  /** What is running (`currentJob`), never `snap.run`, which can trail a run that ended. */
  readonly job: CurrentJob | null
  readonly ui: ReturnType<typeof useUi.getState>
  readonly capabilities: ClientCapabilities
  readonly exec: (command: CommandJson) => Promise<ExecResult>
  /** Like `exec`, answering the command's own value type. */
  readonly run: CommandClient["run"]
  readonly toast: (message: string) => void
  readonly app: AppActions
}

export interface CommandSpec {
  readonly id: string
  readonly label: string
  /** Ribbon placement; null = palette and shortcuts only. */
  readonly tab: CommandMenu | null
  readonly group: string
  readonly icon: IconName
  readonly shortcut?: string
  readonly keywords?: string
  readonly tooltip?: string
  /**
   * Whether this client can ever run it (a capability). One it can't is not listed anywhere, rather
   * than shown disabled with a reason no action could fix. Ask `isOffered`.
   */
  readonly offered?: (c: Ctx) => boolean
  /** Why the command can't run now, or null when it can. Ask `canRun` rather than testing this. */
  readonly disabledReason?: (c: Ctx) => string | null
  /** For toggles: whether it is on. */
  readonly active?: (c: Ctx) => boolean
  /** One of a set where exactly one is on (its menu group is a radio group). */
  readonly radio?: true
  readonly run: (c: Ctx) => void
}

const needGeometry = (c: Ctx) =>
  c.snap?.geometry.status === "loaded" ? null : "Open a part first."
const needResults = (c: Ctx) => (c.snap?.results ? null : "Run the study to see results.")
const notRunning = (c: Ctx) => (c.job !== null ? "A run is in progress." : null)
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

/** What an advisor suggests for a new support or load, as selection-box tokens. */
function suggested(c: Ctx, kind: "support" | "load"): Token[] {
  const snap = c.snap
  if (snap?.geometry.status !== "loaded") return []
  const names = suggestTargets(kind, {
    features: snap.geometry.features,
    selections: snap.selections,
    supported: snap.items
      .filter((i) => i.kind === "support" && !i.suppressed)
      .flatMap((i) => i.faces),
  })
  return names.flatMap((n) => selectorToTokens(n, snap))
}

function openFixture(c: Ctx, kind: SupportKind) {
  c.ui.openEditor({ kind: "fixture", target: { new: kind } }, preselection(c))
}
function openLoad(c: Ctx, kind: LoadKind) {
  c.ui.openEditor(
    { kind: "load", target: { new: kind } },
    kind === "gravity" ? [] : preselection(c),
  )
}

const supportCmd = <K extends SupportKind>(kind: K) =>
  ({
    id: `fixture.${kind}`,
    label: SUPPORT_UI[kind].title,
    tab: "fixtures",
    group: "Fixtures",
    icon: SUPPORT_UI[kind].icon,
    tooltip: SUPPORT_UI[kind].tooltip,
    keywords: "support fixture restraint",
    disabledReason: needGeometry,
    run: (c) => openFixture(c, kind),
  }) as const satisfies CommandSpec

const loadCmd = <K extends LoadKind>(kind: K) =>
  ({
    id: `load.${kind}`,
    label: LOAD_UI[kind].title,
    tab: "loads",
    group: "Loads",
    icon: LOAD_UI[kind].icon,
    tooltip: LOAD_UI[kind].tooltip,
    keywords: "external load",
    disabledReason: needGeometry,
    run: (c) => openLoad(c, kind),
  }) as const satisfies CommandSpec

const viewCmd = <V extends StandardView>(view: V, label: string, key: string) =>
  ({
    id: `view.${view}`,
    label: `${label} view`,
    tab: null,
    group: "View",
    icon: "view",
    shortcut: key,
    run: (c) => c.ui.requestView(view),
  }) as const satisfies CommandSpec

export const COMMANDS = [
  // Study
  {
    id: "geometry.open",
    label: "Open STEP",
    tab: "study",
    group: "Geometry",
    icon: "step-file",
    shortcut: "mod+o",
    tooltip: "Import a STEP file (geometry.import).",
    keywords: "import file step stp",
    run: (c) => c.app.openFile(),
  },
  {
    id: "geometry.sample",
    label: "Sample bracket",
    tab: "study",
    group: "Geometry",
    icon: "sample",
    tooltip: "Open the L-bracket sample.",
    run: (c) => void c.exec({ cmd: "geometry.import", path: SAMPLE_PATH }),
  },
  {
    id: "geometry.solidcraft",
    label: "Link SolidCraft",
    tab: "study",
    group: "Geometry",
    icon: "link",
    tooltip: "Follow a live SolidCraft part; edits there rerun the study here.",
    offered: (c) => c.capabilities.linkSolidCraft,
    run: (c) => void c.exec({ cmd: "geometry.import", path: "solidcraft://active" }),
  },
  {
    id: "study.material",
    label: "Material",
    tab: "study",
    group: "Setup",
    icon: "material",
    keywords: "aluminium steel",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "material" }),
  },
  {
    id: "study.settings",
    label: "Targets",
    tab: "study",
    group: "Setup",
    icon: "targets",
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
    icon: "check-study",
    tooltip: "List setup problems and their fixes.",
    disabledReason: needGeometry,
    run: (c) => {
      void c.exec({ cmd: "study.check" })
      c.ui.setOpen("problems", true)
    },
  },

  // Fixtures
  ...SUPPORT_KINDS.map(supportCmd),
  {
    id: "fixture.advisor",
    label: "Fixtures Advisor",
    tab: "fixtures",
    group: "Advisor",
    icon: "advisor",
    tooltip: "Suggests fixtures: bolt holes are usually fixed.",
    disabledReason: needGeometry,
    run: (c) =>
      c.ui.openEditor({ kind: "fixture", target: { new: "fixed" } }, suggested(c, "support")),
  },

  // External loads
  ...LOAD_KINDS.map(loadCmd),
  {
    id: "load.advisor",
    label: "External Loads Advisor",
    tab: "loads",
    group: "Advisor",
    icon: "advisor",
    tooltip: "Suggests where a load usually goes: the hole farthest from the fixtures.",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "load", target: { new: "force" } }, suggested(c, "load")),
  },

  // Mesh
  {
    id: "mesh.settings",
    label: "Mesh",
    tab: "mesh",
    group: "Mesh",
    icon: "mesh",
    tooltip: "Element size, from coarse to fine.",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "mesh" }),
  },
  {
    id: "mesh.control",
    label: REFINE_TITLE,
    tab: "mesh",
    group: "Mesh",
    icon: "mesh-control",
    tooltip: "Smaller elements on chosen faces.",
    keywords: "refine local",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "refine", target: { new: "refine" } }, preselection(c)),
  },
  {
    id: "view.mesh",
    label: "Show mesh",
    tab: "mesh",
    group: "Display",
    icon: "grid-2x2",
    shortcut: "m",
    tooltip: "Draw element edges on the result surface.",
    disabledReason: (c) => (c.snap?.results ? null : "Run the study to mesh the part."),
    active: (c) => c.ui.meshView,
    run: (c) => c.ui.showMesh(!c.ui.meshView),
  },

  // Run
  {
    id: "study.run",
    label: "Run",
    tab: "run",
    group: "Solve",
    icon: "run",
    shortcut: "mod+r",
    tooltip: "Mesh, solve and check the result.",
    keywords: "solve analyse",
    disabledReason: both(needGeometry, notRunning, (c) => {
      const n = c.snap?.problems.filter((p) => p.severity === "error").length ?? 0
      return n > 0 ? `${plural(n, { one: "problem", other: "problems" })} to fix first.` : null
    }),
    run: (c) => void c.exec({ cmd: "study.run" }),
  },
  {
    id: "run.problems",
    label: "Problems",
    tab: "run",
    group: "Solve",
    icon: "check-study",
    tooltip: "Setup problems with fixes.",
    disabledReason: needGeometry,
    run: (c) => c.ui.setOpen("problems", true),
  },

  // Results
  {
    id: "plot.stress",
    label: "Stress",
    tab: "results",
    group: "Plots",
    icon: "stress",
    tooltip: "von Mises stress (Stress1).",
    keywords: "von mises",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "vonMises",
    run: (c) => c.ui.showPlot("vonMises"),
  },
  {
    id: "plot.displacement",
    label: "Displacement",
    tab: "results",
    group: "Plots",
    icon: "displacement",
    tooltip: "Resultant displacement (Displacement1).",
    keywords: "deflection ures",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "displacement",
    run: (c) => c.ui.showPlot("displacement"),
  },
  {
    id: "plot.fos",
    label: "Factor of Safety",
    tab: "results",
    group: "Plots",
    icon: "safety-factor",
    tooltip: "Yield strength ÷ von Mises (Factor of Safety1).",
    keywords: "fos safety",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "safetyFactor",
    run: (c) => c.ui.showPlot("safetyFactor"),
  },
  {
    id: "results.deformed",
    label: "Deformed",
    tab: "results",
    group: "Display",
    icon: "deformed",
    shortcut: "d",
    tooltip: "Draw the deformed shape (auto scale).",
    disabledReason: needResults,
    active: (c) => c.ui.deformation !== "undeformed",
    run: (c) => c.ui.toggleDeformed(),
  },
  {
    id: "results.animate",
    label: "Animate",
    tab: "results",
    group: "Display",
    icon: "animate",
    shortcut: "a",
    tooltip: "Loop between undeformed and deformed.",
    disabledReason: needResults,
    active: (c) => c.ui.deformation === "animating",
    run: (c) => c.ui.toggleAnimate(),
  },
  {
    id: "results.probe",
    label: "Probe",
    tab: "results",
    group: "Inspect",
    icon: "probe",
    shortcut: "p",
    tooltip: "Click the part to read the value there.",
    disabledReason: needResults,
    active: (c) => c.ui.mode.kind === "probing",
    run: (c) => c.ui.toggleProbing(),
  },
  {
    id: "results.clearProbes",
    label: "Clear probes",
    tab: "results",
    group: "Inspect",
    icon: "circle-x",
    disabledReason: (c) =>
      needResults(c) ?? (c.ui.probes.length > 0 ? null : "No probes to clear."),
    run: (c) => c.ui.clearProbes(),
  },
  {
    id: "results.rainbow",
    label: "Rainbow",
    tab: "results",
    group: "Colour map",
    icon: "colormap",
    tooltip: "The classic rainbow colour map.",
    keywords: "colormap colour map",
    disabledReason: needResults,
    active: (c) => c.ui.colormap === "rainbow",
    radio: true,
    run: (c) => {
      if (c.ui.colormap !== "rainbow") c.ui.toggleColormap()
    },
  },
  {
    id: "results.turbo",
    label: "Turbo",
    tab: "results",
    group: "Colour map",
    icon: "colormap",
    tooltip: "A perceptually even colour map.",
    keywords: "colormap colour map",
    disabledReason: needResults,
    active: (c) => c.ui.colormap === "turbo",
    radio: true,
    run: (c) => {
      if (c.ui.colormap !== "turbo") c.ui.toggleColormap()
    },
  },
  {
    id: "results.banded",
    label: "Banded",
    tab: "results",
    group: "Legend",
    icon: "contrast",
    tooltip: "Discrete colour bands instead of a smooth contour.",
    disabledReason: needResults,
    active: (c) => c.ui.banded,
    run: (c) => c.ui.toggle("banded"),
  },

  // Report
  {
    id: "report.open",
    label: "Report",
    tab: "report",
    group: "Report",
    icon: "report",
    tooltip: "One-page report: setup, who set it up, verdict.",
    disabledReason: needResults,
    run: (c) => c.app.navigate("/report"),
  },
  {
    id: "report.export",
    label: "Export report",
    tab: "report",
    group: "Report",
    icon: "file-down",
    tooltip: "Save the report as a PDF, Word document or HTML file.",
    disabledReason: needResults,
    run: (c) => c.app.navigate("/report"),
  },
  {
    id: "study.save",
    label: "Save study",
    tab: "report",
    group: "File",
    icon: "save",
    shortcut: "mod+s",
    disabledReason: needGeometry,
    run: async (c) => {
      const saved = await c.run({ cmd: "study.save" })
      if (Result.isSuccess(saved)) c.toast(`Saved ${saved.success.path}.`)
    },
  },

  // Palette and shortcuts only
  {
    id: "edit.undo",
    label: "Undo",
    tab: null,
    group: "Edit",
    icon: "undo",
    shortcut: "mod+z",
    disabledReason: (c) => (c.snap?.canUndo === true ? null : "Nothing to undo."),
    run: (c) => void c.exec({ cmd: "history.undo" }),
  },
  {
    id: "edit.redo",
    label: "Redo",
    tab: null,
    group: "Edit",
    icon: "redo",
    shortcut: "mod+shift+z",
    disabledReason: (c) => (c.snap?.canRedo === true ? null : "Nothing to redo."),
    run: (c) => void c.exec({ cmd: "history.redo" }),
  },
  {
    id: "app.palette",
    label: "Search commands",
    tab: null,
    group: "App",
    icon: "search",
    shortcut: "mod+k",
    run: (c) => c.ui.setOpen("palette", !c.ui.paletteOpen),
  },
  {
    id: "view.fit",
    label: "Fit view",
    tab: null,
    group: "View",
    icon: "maximize",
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
    icon: "square-dashed-mouse-pointer",
    active: (c) => c.ui.edges,
    run: (c) => c.ui.toggle("edges"),
  },
  {
    id: "app.theme",
    label: "Switch theme",
    tab: null,
    group: "App",
    icon: "sun-moon",
    keywords: "dark light",
    run: (c) => c.ui.setTheme(c.ui.theme === "dark" ? "light" : "dark"),
  },
  {
    id: "app.dock",
    label: "Show or hide activity",
    tab: null,
    group: "App",
    icon: "panel-bottom",
    shortcut: "mod+j",
    run: (c) => c.ui.setOpen("activity", !c.ui.activityOpen),
  },
  {
    id: "agents.pause",
    label: "Pause agents",
    tab: null,
    group: "Agents",
    icon: "pause",
    keywords: "stop claude",
    disabledReason: (c) => (c.snap ? null : "Not connected to a Loadpath session yet."),
    active: (c) => c.snap?.agents.paused ?? false,
    run: (c) => void c.exec({ cmd: "agents.pause", paused: !(c.snap?.agents.paused ?? false) }),
  },
  {
    id: "demo.agent",
    label: "Play agent session",
    tab: null,
    group: "Demo",
    icon: "play",
    keywords: "claude demo watch",
    disabledReason: (c) => (c.capabilities.agentDemo ? null : "Only in the sample session."),
    run: (c) => c.app.playAgentDemo(),
  },
  {
    id: "app.shortcuts",
    label: "Keyboard shortcuts",
    tab: null,
    group: "App",
    icon: "keyboard",
    run: (c) => c.ui.setOpen("palette", true),
  },
] as const satisfies readonly CommandSpec[]

/** Every command's id, checked at compile time: `runCommand("fixture.advisr")` does not build. */
export type CommandId = (typeof COMMANDS)[number]["id"]

/** The registry as plain specs, for the menus and the palette that list every command. */
export const COMMAND_SPECS: readonly CommandSpec[] = COMMANDS

const BY_ID = new Map<string, CommandSpec>(COMMANDS.map((c) => [c.id, c]))

/** The command with this id. Every `CommandId` names one, so this never misses. */
export function commandById(id: CommandId): CommandSpec {
  const cmd = BY_ID.get(id)
  if (cmd === undefined) throw new Error(`No command ${id}`)
  return cmd
}

/** Whether this client lists the command at all (menus, palette, shortcuts). */
export const isOffered = (cmd: CommandSpec, c: Ctx): boolean => cmd.offered?.(c) ?? true

/** Whether a command can run now. The one place that reads `disabledReason` as a boolean. */
export const canRun = (cmd: CommandSpec, c: Ctx): boolean =>
  isOffered(cmd, c) && (cmd.disabledReason?.(c) ?? null) === null

/** Match a keyboard event against command shortcuts. */
export function matchShortcut(e: KeyboardEvent): CommandSpec | undefined {
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  return COMMAND_SPECS.find((c) => {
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
