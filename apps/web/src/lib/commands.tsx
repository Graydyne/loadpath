import { Result } from "effect"
import type { CurrentJob } from "../state/run"
import { studyJob } from "./study-jobs"
import {
  type CommandName,
  DEFAULT_SAMPLE,
  AVAILABLE_LOAD_KINDS,
  SAMPLES,
  SAMPLE_NAMES,
  type SampleName,
  plural,
  AVAILABLE_SUPPORT_KINDS,
  type AvailableLoadKind,
  type AvailableSupportKind,
  type AnalysisType,
  type CommandClient,
  type ResultField,
  THERMAL_KINDS,
  type ThermalKind,
  type CommandJson,
  type PlacedClip,
  RESULT_EXPORT_FILE,
  type TabId,
  type TabsView,
  type UpAxis,
  type Vec3,
  flatFacesPlane,
  staticResultsOf,
} from "@loadpath/contracts"
import { LOAD_STUDY, REFINE_TITLE, facesPlace, suggestTargets } from "@loadpath/study"
import type { IconName } from "../components/icon"
import type { ClientCapabilities } from "../client/session-client"
import type { ExecResult } from "../protocol/rpc"
import type { LoadKind, StudySnapshot, SupportKind } from "../protocol"
import type { StandardView, UiState } from "../state/ui-store"
import { LOAD_UI, SUPPORT_UI, THERMAL_UI } from "./item-kinds"
import { STUDY_TYPES, hasPlot } from "./analysis-kinds"
import { NAV_PRESETS, type NavPresetId } from "./navigation"
import { chordKey, chordsOn, HERE, type Chords, type Where } from "./shortcuts"
import { pendingProposal } from "./proposal"
import { historyLabelOf } from "./history-step"
import { RESULT_HIDDEN_REASON, resultHidden } from "./result-shown"
import { missingFor, missingStep } from "./prerequisites"
import { facesToTokens, selectorToTokens, tokenFaces, type Token } from "./selection"
import { facesLook } from "./normal-to"
import { faceInfoMap, partPlaces } from "./study-view"
import { upOf } from "./up-frame"
import { stillShown } from "../state/session-store"
import { lobbyTab, tabBeside } from "./study-tabs"

/** Which command-bar menu a command lives in (SolidWorks CommandManager tabs). */
export type CommandMenu =
  "study" | "fixtures" | "loads" | "thermal" | "mesh" | "run" | "results" | "report"

/** The sample the app offers: the server copies it into the study folder and opens it. */
export const SAMPLE = SAMPLES[DEFAULT_SAMPLE]

/** What the app shell does for commands that leave the study: files, routes, the demo. */
export interface AppActions {
  readonly openFile: () => void
  readonly navigate: (to: "/" | "/report") => void
  readonly playAgentDemo: () => void
  /** The viewport's right-click menu, opened from the keyboard at the hovered or selected faces. */
  readonly openViewMenu: () => void
  /** Close a study tab, asking first when it has unsaved changes or a run going. */
  readonly closeTab: (tab: TabId) => void
  /** Check for Updates, answered in a notice; null outside the desktop app. */
  readonly checkForUpdates: (() => void) | null
}

/**
 * One registry for every UI command (SolidCraft's CommandSpec shape: id, label, tab, group,
 * icon, shortcut, disabledReason). The ribbon, the ⌘K palette and keyboard shortcuts all
 * read from here, so a command can't exist in one place and be missing from another. Commands
 * reach the session and the shell only through `Ctx` (components/shell/command-context.ts builds
 * it), so this registry imports no store.
 */
/**
 * What commands may read of the UI store. Not the pointer's hover or the camera's requests: those
 * change on every mouse move and view change, and every command surface re-renders with this.
 */
export type CommandUi = Omit<
  UiState,
  "hoverFace" | "preview" | "viewRequest" | "focusRequest" | "viewAsk" | "cameraTouchedAt"
>

export interface Ctx {
  readonly snap: StudySnapshot | null
  /** What is running (`currentJob`), never `snap.run`, which can trail a run that ended. */
  readonly job: CurrentJob | null
  readonly ui: CommandUi
  readonly capabilities: ClientCapabilities
  /** The session's study tabs; null when it has none (the in-browser demo). */
  readonly tabs: TabsView | null
  readonly exec: (command: CommandJson) => Promise<ExecResult>
  /** Like `exec`, answering the command's own value type. */
  readonly run: CommandClient["run"]
  readonly toast: (message: string) => void
  readonly app: AppActions
}

export interface CommandSpec {
  readonly id: string
  /** Its name, as the palette searches it. Shown as `says` when it has one (ask `labelOf`). */
  readonly label: string
  /** The label with the data it acts on ("Undo added force 500 N … (Claude)"). */
  readonly says?: (c: Ctx) => string
  /** Ribbon placement; null = palette and shortcuts only. */
  readonly tab: CommandMenu | null
  readonly group: string
  readonly icon: IconName
  /** Its key chord ("mod+s"), or several by platform and host; read them with `chordsOf`. */
  readonly shortcut?: string | Chords
  readonly keywords?: string
  readonly tooltip?: string
  /**
   * Whether this client can ever run it (a capability). One it can't is not listed anywhere, rather
   * than shown disabled with a reason no action could fix. Ask `isOffered`.
   */
  readonly offered?: (c: Ctx) => boolean
  /**
   * The session command it sends, when it sends one: until that command's earlier steps are there
   * (@loadpath/contracts COMMAND_PREREQUISITES), it is disabled with the agent's own reason ("No
   * load yet. Add one with load.add.").
   */
  readonly sends?: CommandName
  /** Why the command can't run now, or null when it can. Ask `canRun` rather than testing this. */
  readonly disabledReason?: (c: Ctx) => string | null
  /** For toggles: whether it is on. */
  readonly active?: (c: Ctx) => boolean
  /** One of a set where exactly one is on (its menu group is a radio group). */
  readonly radio?: true
  readonly run: (c: Ctx) => void
}

/** What a command's menu row, palette row and tooltip say now. */
export const labelOf = (spec: CommandSpec, c: Ctx): string => spec.says?.(c) ?? spec.label

/**
 * A `run` whose work answers later. Nothing waits for a command's run, so a failure is told in a
 * toast ("Save study failed: …") rather than dropped as an unhandled rejection.
 */
const later =
  (label: string, work: (c: Ctx) => Promise<void>): CommandSpec["run"] =>
  (c) => {
    work(c).catch((error: unknown) =>
      c.toast(`${label} failed: ${error instanceof Error ? error.message : String(error)}`),
    )
  }

const needGeometry = (c: Ctx) => missingStep("part", c.snap)
const noProposal = (c: Ctx) =>
  pendingProposal(c.snap) === null ? "No agent proposal is waiting." : null
const needResults = (c: Ctx) => missingStep("results", c.snap)
/** A tool that reads the drawn contour (probe, section) needs it on screen. */
const needShown = (c: Ctx) => {
  const hidden = resultHidden({
    results: (c.snap?.results ?? null) !== null,
    plot: c.ui.plot,
    proposal: pendingProposal(c.snap) !== null,
    meshQuality: c.ui.meshQuality && (c.snap?.mesh.generated ?? null) !== null,
  })
  return hidden === null ? null : RESULT_HIDDEN_REASON[hidden]
}
const needVolume = (c: Ctx) =>
  needShown(c) ??
  (c.snap?.results?.volume
    ? null
    : "This run has no volume field to fill a cut face. Run the study again.")
/** Where the verdict says the part is weakest, as "Show weakest spot" goes there. */
const weakestOf = (c: Ctx): Vec3 | null => {
  const peaks = c.snap?.results ? staticResultsOf(c.snap.results.summary)?.peaks : undefined
  return peaks === undefined || peaks.safetyFactor.min === null
    ? null
    : (peaks.governing?.at ?? null)
}
/** The selected faces' shared plane, as view.set {clip: {through: faces}} places it. */
const selectedPlane = (c: Ctx): PlacedClip | null => {
  const faces = faceInfoMap(c.snap)
  const plane = flatFacesPlane(c.ui.selection.flatMap((id) => faces.get(id) ?? []))
  const places = partPlaces(c.snap)
  return plane === null
    ? null
    : {
        ...plane,
        ...(places === null ? {} : { label: facesPlace(places, c.ui.selection) }),
      }
}
const notRunning = (c: Ctx) => (c.job !== null ? "A run is in progress." : null)
/** A mesh study checks the static run the results show, as it is now. */
const freshStaticResults = (c: Ctx) => {
  const missing = missingStep("results", c.snap) ?? missingStep("freshResults", c.snap)
  if (missing !== null) return missing
  const results = c.snap?.results
  return results && staticResultsOf(results.summary) === null
    ? "Only a static study has a mesh study."
    : null
}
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
    // A load on the whole part has no faces to start from.
    LOAD_STUDY[kind].acts === "body" ? [] : preselection(c),
  )
}

const supportCmd = <K extends AvailableSupportKind>(kind: K) =>
  ({
    id: `fixture.${kind}`,
    label: SUPPORT_UI[kind].title,
    tab: "fixtures",
    group: "Fixtures",
    icon: SUPPORT_UI[kind].icon,
    tooltip: SUPPORT_UI[kind].tooltip,
    keywords: "support fixture restraint",
    sends: "support.add",
    run: (c) => openFixture(c, kind),
  }) as const satisfies CommandSpec

/** The type whose plots the results show: the run's, else the study's before any run. */
const plotType = (c: Ctx): AnalysisType =>
  c.snap?.results?.summary.analysis ?? c.snap?.analysis.type ?? "static"

/** A plot command is listed only where the study's type has that plot (ANALYSIS_FIELDS). */
const plotOffered = (field: ResultField) => (c: Ctx) => hasPlot(plotType(c), field)

const thermalCmd = <K extends ThermalKind>(kind: K) =>
  ({
    id: `thermal.${kind}`,
    label: THERMAL_UI[kind].title,
    tab: "thermal",
    group: "Thermal Loads",
    icon: THERMAL_UI[kind].icon,
    tooltip: THERMAL_UI[kind].tooltip,
    keywords: "thermal heat temperature",
    disabledReason: needGeometry,
    run: (c) =>
      c.ui.openEditor(
        { kind: "thermal", target: { new: kind } },
        // Heat power with no faces is made in the whole part: start from none.
        THERMAL_UI[kind].faces === "optional" ? [] : preselection(c),
      ),
  }) as const satisfies CommandSpec

/** The study's type, as the study type menu sets it (study.set analysis). */
const studyTypeCmd = (t: (typeof STUDY_TYPES)[number]) =>
  ({
    id: `study.type.${t.type}`,
    label: `${t.title} study`,
    tab: "study",
    group: "Study type",
    icon: "targets",
    tooltip: t.about,
    keywords: "study type analysis thermal static transient heat",
    disabledReason: (c) =>
      needGeometry(c) ?? (t.available ? null : "Not available in this build yet."),
    active: (c) => c.snap?.analysis.type === t.type,
    radio: true,
    run: (c) => {
      if (c.snap?.analysis.type !== t.type)
        void c.exec({ cmd: "study.set", analysis: { type: t.type } })
    },
  }) as const satisfies CommandSpec

const loadCmd = <K extends AvailableLoadKind>(kind: K) =>
  ({
    id: `load.${kind}`,
    label: LOAD_UI[kind].title,
    tab: "loads",
    group: "Loads",
    icon: LOAD_UI[kind].icon,
    tooltip: LOAD_UI[kind].tooltip,
    keywords: "external load",
    sends: "load.add",
    run: (c) => openLoad(c, kind),
  }) as const satisfies CommandSpec

/** Opening one bundled sample: one command each, in SAMPLE_NAMES order, so a new sample is listed. */
const sampleCmd = <N extends SampleName>(name: N) =>
  ({
    id: `geometry.sample.${name}`,
    label: `Sample ${SAMPLES[name].title}`,
    tab: "study",
    group: "Geometry",
    icon: "sample",
    tooltip: `Open the sample ${SAMPLES[name].title} (study.sample).`,
    run: (c) => void c.exec({ cmd: "study.sample", name }),
  }) as const satisfies CommandSpec

/** The command that opens the default sample ("or open the sample ..."). */
export const DEFAULT_SAMPLE_COMMAND = `geometry.sample.${DEFAULT_SAMPLE}` as const

const navCmd = <P extends NavPresetId>(preset: P) =>
  ({
    id: `view.nav.${preset}`,
    label: `Mouse: ${NAV_PRESETS[preset].label.toLowerCase()}`,
    tab: null,
    group: "View",
    icon: "mouse",
    keywords: "mouse navigation rotate pan zoom orbit",
    tooltip: NAV_PRESETS[preset].help,
    active: (c) => c.ui.navPreset === preset,
    radio: true,
    run: (c) => c.ui.setNavPreset(preset),
  }) as const satisfies CommandSpec

/** The faces the view commands act on: the open panel's selection box, else the selection. */
const selectedFaces = (c: Ctx) =>
  c.ui.mode.kind === "editing" ? tokenFaces(c.ui.pick) : c.ui.selection
const selectedLook = (c: Ctx) =>
  c.snap === null ? null : facesLook(faceInfoMap(c.snap), selectedFaces(c))

/** Which model axis the view shows up: a study setting (study.set up), saved with the study. */
const upCmd = <U extends UpAxis>(up: U, label: string) =>
  ({
    id: up === "+Z" ? "view.up.z" : "view.up.y",
    label,
    tab: null,
    group: "View",
    icon: "up-axis",
    keywords: "up axis orientation y-up z-up solidworks lying on its back",
    tooltip:
      up === "+Y"
        ? "Show the part with its Y axis up, as many CAD programs draw it. Only the view turns."
        : "Show the part with its Z axis up. Only the view turns.",
    disabledReason: needGeometry,
    active: (c) => upOf(c.snap) === up,
    radio: true,
    run: (c) => {
      if (upOf(c.snap) !== up) void c.exec({ cmd: "study.set", up })
    },
  }) as const satisfies CommandSpec & { readonly id: `view.up.${"z" | "y"}` }

const viewCmd = <V extends StandardView>(view: V, label: string, key: string) =>
  ({
    id: `view.${view}`,
    label: `${label} view`,
    tab: null,
    group: "View",
    icon: "view",
    // Ctrl+number as in SolidWorks, in the desktop app only: Chrome takes Ctrl+1 to Ctrl+8.
    shortcut: { all: [key], desktop: [`mod+${key}`] },
    run: (c) => c.ui.requestView(view),
  }) as const satisfies CommandSpec

const hasTabs = (c: Ctx) => c.tabs !== null
const onlyTab = (c: Ctx) =>
  c.tabs !== null && c.tabs.before.length + c.tabs.after.length > 0 ? null : "There is one tab."
/** Show the tab beside the shown one, as VS Code's next and previous editor (⌥⌘→, ⌥⌘←). */
const tabStep = (step: 1 | -1, label: string, key: string) =>
  ({
    id: `tab.${step === 1 ? "next" : "previous"}`,
    label,
    tab: null,
    group: "Tabs",
    icon: step === 1 ? "chevron-right" : "chevron-left",
    shortcut: { desktop: [`mod+alt+${key}`] },
    offered: hasTabs,
    disabledReason: onlyTab,
    run: (c) => {
      const next = c.tabs === null ? null : tabBeside(c.tabs, step)
      if (next !== null) void c.exec({ cmd: "tab.switch", tab: next.id })
    },
  }) as const satisfies CommandSpec

const COMMANDS = [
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
  ...SAMPLE_NAMES.map(sampleCmd),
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
    tooltip: "Study type, targets and the design goal.",
    keywords: "study settings safety factor displacement",
    disabledReason: needGeometry,
    run: (c) => c.ui.openEditor({ kind: "study" }),
  },
  ...STUDY_TYPES.map(studyTypeCmd),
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
  ...AVAILABLE_SUPPORT_KINDS.map(supportCmd),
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
  ...AVAILABLE_LOAD_KINDS.map(loadCmd),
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

  // Thermal loads
  ...THERMAL_KINDS.map(thermalCmd),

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
    tooltip: "Draw element edges on the part.",
    disabledReason: (c) =>
      c.snap?.results || c.snap?.mesh.generated ? null : "Create the mesh or run the study first.",
    active: (c) => c.ui.meshView,
    run: (c) => c.ui.showMesh(!c.ui.meshView),
  },
  {
    id: "mesh.generate",
    label: "Create mesh",
    tab: "mesh",
    group: "Display",
    icon: "mesh-control",
    tooltip: "Mesh the part without solving, to check the mesh first.",
    keywords: "generate preview quality",
    sends: "mesh.generate",
    disabledReason: notRunning,
    run: (c) => {
      const here = stillShown()
      void c.exec({ cmd: "mesh.generate" }).then((r) => {
        if (r.ok && here()) c.ui.showMeshQuality(true)
      })
    },
  },
  {
    id: "view.meshQuality",
    label: "Mesh quality",
    tab: "mesh",
    group: "Display",
    icon: "grid-2x2",
    tooltip: "Colour the mesh by element quality; red is poor.",
    disabledReason: (c) => (c.snap?.mesh.generated ? null : "Create the mesh first."),
    active: (c) => c.ui.meshQuality,
    run: (c) => c.ui.showMeshQuality(!c.ui.meshQuality),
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
    sends: "study.run",
    disabledReason: both(notRunning, (c) => {
      const n = c.snap?.problems.filter((p) => p.severity === "error").length ?? 0
      return n > 0 ? `${plural(n, { one: "problem", other: "problems" })} to fix first.` : null
    }),
    run: (c) => void c.exec({ cmd: "study.run" }),
  },
  {
    // The Run control's square and the title bar's Stop ask first; the palette is asked already.
    id: "run.cancel",
    label: "Cancel run",
    tab: null,
    group: "Solve",
    icon: "square",
    keywords: "stop abort solve claude agent",
    disabledReason: (c) => (studyJob(c.job?.kind) !== null ? null : "Nothing is running."),
    run: (c) => void c.exec({ cmd: "study.cancel" }),
  },
  {
    id: "study.converge",
    label: "Check mesh independence",
    tab: "run",
    group: "Solve",
    icon: "mesh",
    tooltip: "Solve two coarser meshes and say how much the mesh could move the result.",
    keywords: "convergence gci refinement mesh study error band",
    sends: "study.converge",
    disabledReason: both(notRunning, freshStaticResults),
    run: (c) => void c.exec({ cmd: "study.converge" }),
  },
  {
    // The part's file was exported again: read it (supports and loads re-match) and run.
    id: "study.reimportRun",
    label: "Re-import and re-run",
    tab: null,
    group: "Solve",
    icon: "refresh-cw",
    tooltip: "Read the part's file again, then mesh, solve and say how the verdict changed.",
    keywords: "reload update cad export step changed design",
    disabledReason: both(needGeometry, notRunning),
    run: (c) => void c.exec({ cmd: "study.run", reimport: true }),
  },
  {
    id: "study.follow",
    label: "Re-run when the part's file changes",
    tab: null,
    group: "Solve",
    icon: "refresh-cw",
    tooltip: "When a CAD tool or an agent exports the part again, re-import it and run on its own.",
    keywords: "auto automatic watch follow cad export step design",
    disabledReason: needGeometry,
    active: (c) => c.snap?.follow?.autoRerun === true,
    run: (c) => void c.exec({ cmd: "study.follow", autoRerun: c.snap?.follow?.autoRerun !== true }),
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
    id: "plot.temperature",
    label: "Temperature",
    tab: "results",
    group: "Plots",
    icon: "plot-temperature",
    tooltip: "Temperature, °C (Thermal1).",
    keywords: "thermal heat hot",
    offered: plotOffered("temperature"),
    disabledReason: needResults,
    active: (c) => c.ui.plot === "temperature",
    run: (c) => c.ui.showPlot("temperature"),
  },
  {
    id: "plot.heatFlux",
    label: "Heat flux",
    tab: "results",
    group: "Plots",
    icon: "plot-heat-flux",
    tooltip: "How much heat flows through each point, W/m² (Thermal2).",
    keywords: "thermal heat flow",
    offered: plotOffered("heatFlux"),
    disabledReason: needResults,
    active: (c) => c.ui.plot === "heatFlux",
    run: (c) => c.ui.showPlot("heatFlux"),
  },
  {
    id: "plot.stress",
    offered: plotOffered("vonMises"),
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
    offered: plotOffered("displacement"),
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
    offered: plotOffered("safetyFactor"),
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
    id: "plot.error",
    offered: plotOffered("error"),
    label: "Error estimate",
    tab: "results",
    group: "Plots",
    icon: "mesh-control",
    tooltip: "Where the mesh is too coarse for the stress (energy norm error).",
    keywords: "err energy norm refine convergence",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "error",
    run: (c) => c.ui.showPlot("error"),
  },
  {
    id: "plot.plastic-strain",
    label: "Plastic strain",
    tab: "results",
    group: "Plots",
    icon: "stress",
    tooltip: "Equivalent plastic strain: where the material yielded, and by how much (Strain1).",
    keywords: "peeq plasticity yield permanent strain1",
    disabledReason: (c) =>
      needResults(c) ??
      (c.snap?.results?.fields?.plasticStrain === undefined
        ? "This run has no plastic strain: turn plasticity on in the study's settings and run again."
        : null),
    active: (c) => c.ui.plot === "plasticStrain",
    run: (c) => c.ui.showPlot("plasticStrain"),
  },
  {
    id: "plot.stress-element",
    offered: plotOffered("vonMises"),
    label: "Element stress",
    tab: "results",
    group: "Plots",
    icon: "stress",
    tooltip: "von Mises as element values, not averaged across elements.",
    keywords: "unaveraged nodal averaged element values",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "vonMises" && c.ui.stress === "element",
    run: (c) => c.ui.setStress(c.ui.stress === "element" ? "averaged" : "element"),
  },
  {
    id: "plot.p1",
    offered: plotOffered("principalMax"),
    label: "Principal P1",
    tab: "results",
    group: "Plots",
    icon: "stress",
    tooltip: "The largest principal stress: red tension, blue compression.",
    keywords: "principal tension max stress2",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "principalMax",
    run: (c) => c.ui.showPlot("principalMax"),
  },
  {
    id: "plot.damage",
    label: "Fatigue damage",
    tab: "results",
    group: "Plots",
    icon: "safety-factor",
    tooltip: "Miner's sum of the required cycles at each point: the part fails where it passes 1.",
    keywords: "fatigue damage miner life cycles",
    disabledReason: (c) =>
      c.snap?.results?.fields?.damage
        ? null
        : "Run a fatigue study with a required life to see its damage.",
    active: (c) => c.ui.plot === "damage",
    run: (c) => c.ui.showPlot("damage"),
  },
  {
    id: "plot.p3",
    offered: plotOffered("principalMin"),
    label: "Principal P3",
    tab: "results",
    group: "Plots",
    icon: "stress",
    tooltip: "The smallest principal stress: blue compression, red tension.",
    keywords: "principal compression min stress3",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "principalMin",
    run: (c) => c.ui.showPlot("principalMin"),
  },
  {
    id: "plot.fos-below",
    offered: plotOffered("safetyFactor"),
    label: "Below target",
    tab: "results",
    group: "Plots",
    icon: "safety-factor",
    tooltip: "Red where the safety factor is below the target, grey where it meets it.",
    keywords: "fos areas below factor of safety two colour",
    disabledReason: needResults,
    active: (c) => c.ui.plot === "safetyFactor" && c.ui.fos === "belowTarget",
    run: (c) =>
      c.ui.setFos(
        c.ui.plot === "safetyFactor" && c.ui.fos === "belowTarget" ? "contour" : "belowTarget",
      ),
  },
  {
    id: "results.deformed",
    offered: plotOffered("displacement"),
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
    offered: plotOffered("displacement"),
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
    id: "results.deformAuto",
    offered: plotOffered("displacement"),
    label: "Automatic scale",
    tab: "results",
    group: "Deformation scale",
    icon: "deformed",
    tooltip: "Draw the largest displacement as a set share of the part's size.",
    keywords: "deformation scale factor exaggerate",
    disabledReason: needResults,
    active: (c) => c.ui.deformScale === "auto",
    radio: true,
    run: (c) => c.ui.setDeformScale("auto"),
  },
  {
    id: "results.deformTrue",
    offered: plotOffered("displacement"),
    label: "True scale",
    tab: "results",
    group: "Deformation scale",
    icon: "deformed",
    tooltip: "Draw the deformed shape as it really moves (×1).",
    keywords: "deformation scale factor 1 actual",
    disabledReason: needResults,
    active: (c) => c.ui.deformScale === 1,
    radio: true,
    run: (c) => c.ui.setDeformScale(1),
  },
  {
    id: "results.undeformed",
    offered: plotOffered("displacement"),
    label: "Undeformed outline",
    tab: "results",
    group: "Display",
    icon: "part",
    tooltip: "Outline the part's original shape over the deformed one.",
    keywords: "ghost superimpose original model",
    disabledReason: (c) =>
      needResults(c) ?? (c.ui.deformation === "undeformed" ? "Turn Deformed on first." : null),
    active: (c) => c.ui.undeformed,
    run: (c) => c.ui.toggle("undeformed"),
  },
  {
    id: "results.isolate",
    offered: plotOffered("vonMises"),
    label: "Isolate sharp corners",
    tab: "results",
    group: "Display",
    icon: "targets",
    tooltip: "Dim the part except the excluded sharp corners.",
    keywords: "singular hot spot isolate singularity",
    disabledReason: (c) =>
      needResults(c) ??
      (c.snap?.results && (staticResultsOf(c.snap.results.summary)?.singularities.length ?? 0) > 0
        ? null
        : "This run has no sharp corners left out."),
    active: (c) => c.ui.isolate,
    run: (c) => c.ui.toggle("isolate"),
  },
  {
    id: "results.probe",
    label: "Probe",
    tab: "results",
    group: "Inspect",
    icon: "probe",
    shortcut: "p",
    tooltip: "Click the part to read the value there.",
    disabledReason: needShown,
    active: (c) => c.ui.mode.kind === "probing",
    run: (c) => c.ui.toggleProbing(),
  },
  {
    id: "results.section",
    label: "Section",
    tab: "results",
    group: "Inspect",
    icon: "section",
    shortcut: "x",
    keywords: "clip cut plane section view inside",
    tooltip: "Cut the part open with a plane to see inside the wall.",
    disabledReason: needVolume,
    active: (c) => c.ui.clip !== null,
    run: (c) => c.ui.setClip(c.ui.clip === null ? { normal: "+Z" } : null),
  },
  {
    id: "results.sectionWeakest",
    label: "Section through weakest spot",
    tab: "results",
    group: "Inspect",
    icon: "section",
    keywords: "clip cut plane section weakest governing inside",
    tooltip: "Cut the part open through where it is weakest, the cut face toward you.",
    disabledReason: (c) =>
      needVolume(c) ??
      (weakestOf(c) === null ? "This run has no weakest spot to cut through." : null),
    run: (c) => {
      const at = weakestOf(c)
      if (at !== null) c.ui.sectionThrough(at, "the weakest spot")
    },
  },
  {
    id: "results.sectionFace",
    label: "Section in this face's plane",
    tab: null,
    group: "Inspect",
    icon: "section",
    keywords: "clip cut plane section face flat inside",
    tooltip: "Cut the part open in the plane of the selected flat face.",
    disabledReason: (c) =>
      needVolume(c) ??
      (c.ui.selection.length === 0
        ? "Select a flat face first."
        : selectedPlane(c) === null
          ? "The selection is not one flat face to take a plane from."
          : null),
    run: (c) => {
      const plane = selectedPlane(c)
      if (plane !== null) c.ui.setClip(plane)
    },
  },
  {
    id: "results.compare",
    label: "Compare with previous run",
    tab: "results",
    group: "Inspect",
    icon: "compare",
    keywords: "compare previous run before after side by side difference change",
    tooltip: "This run beside the one before it, on one scale and one camera.",
    disabledReason: (c) =>
      needResults(c) ??
      (c.snap?.previousResults
        ? null
        : "There is no earlier run to compare with. Change the study and run it again."),
    active: (c) => c.ui.compare !== null,
    run: (c) => c.ui.setCompare(c.ui.compare === null ? "side-by-side" : null),
  },
  {
    id: "results.list",
    label: "List values",
    tab: "results",
    group: "Inspect",
    icon: "table",
    keywords: "list table csv export path values",
    tooltip: "A table of values along a line through the part, ready to copy as CSV.",
    disabledReason: needResults,
    active: (c) => c.ui.listOpen,
    run: (c) => c.ui.setOpen("list", !c.ui.listOpen),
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
  {
    id: "results.rangeAuto",
    label: "Automatic range",
    tab: "results",
    group: "Legend",
    icon: "contrast",
    tooltip: "The legend spans the trusted values.",
    keywords: "legend range min max scale",
    disabledReason: needResults,
    active: (c) => c.ui.plot !== null && (c.ui.ranges[c.ui.plot] ?? "auto") === "auto",
    radio: true,
    run: (c) => c.ui.setRange("auto"),
  },
  {
    id: "results.rangeLimit",
    label: "Scale to yield",
    tab: "results",
    group: "Legend",
    icon: "contrast",
    tooltip: "End the stress legend at yield, the safety factor's at the target.",
    keywords: "legend range yield target max scale",
    disabledReason: needResults,
    active: (c) => c.ui.plot !== null && c.ui.ranges[c.ui.plot] === "limit",
    radio: true,
    run: (c) => c.ui.setRange("limit"),
  },

  // Report
  {
    id: "report.open",
    label: "Open report",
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
    sends: "report.export",
    run: (c) => c.app.navigate("/report"),
  },
  {
    id: "share.viewer",
    label: "3D viewer",
    tab: "results",
    group: "Share",
    icon: "part",
    keywords: "export share html viewer offline browser",
    tooltip:
      "One HTML file with the part, its plots, the legend and the verdict; opens offline in any browser.",
    sends: "results.export",
    run: later("3D viewer", async (c) => {
      const file = await c.run({ cmd: "results.export", format: "viewer" })
      if (Result.isSuccess(file))
        c.toast(`Saved ${file.success.path}. ${RESULT_EXPORT_FILE.viewer.opens}`)
    }),
  },
  {
    id: "share.vtu",
    label: "Results for ParaView",
    tab: "results",
    group: "Share",
    icon: "file-down",
    keywords: "export vtu paraview vtk mesh fields",
    tooltip: "The solved mesh and every field at full precision, as a VTU file for ParaView.",
    sends: "results.export",
    run: later("Results for ParaView", async (c) => {
      const file = await c.run({ cmd: "results.export", format: "vtu" })
      if (Result.isSuccess(file))
        c.toast(`Saved ${file.success.path}. ${RESULT_EXPORT_FILE.vtu.opens}`)
    }),
  },
  {
    id: "share.gif",
    label: "Animation",
    tab: "results",
    group: "Share",
    icon: "animate",
    keywords: "export gif animation deformation loop share",
    tooltip: "The deformation looping as a GIF, for chats and slides.",
    sends: "results.export",
    run: later("Animation", async (c) => {
      const file = await c.run({ cmd: "results.export", format: "gif" })
      if (Result.isSuccess(file))
        c.toast(`Saved ${file.success.path}. ${RESULT_EXPORT_FILE.gif.opens}`)
    }),
  },
  {
    id: "review.notes",
    label: "Review notes",
    tab: "report",
    group: "Review",
    icon: "notes",
    keywords: "markup comment note review annotate",
    tooltip: "Notes on faces or results, kept beside the study and never in its history.",
    disabledReason: needGeometry,
    active: (c) => c.ui.notesOpen,
    run: (c) => c.ui.setOpen("notes", !c.ui.notesOpen),
  },
  {
    id: "study.save",
    label: "Save study",
    tab: "report",
    group: "File",
    icon: "save",
    shortcut: "mod+s",
    disabledReason: needGeometry,
    run: later("Save study", async (c) => {
      const saved = await c.run({ cmd: "study.save" })
      if (Result.isSuccess(saved)) c.toast(`Saved ${saved.success.path}.`)
    }),
  },
  {
    id: "study.copy",
    label: "Copy study…",
    tab: "study",
    group: "File",
    icon: "copy",
    keywords: "copy duplicate study frequency type new study",
    tooltip: "A new study file with this setup, as the same or another study type.",
    disabledReason: needGeometry,
    run: (c) => c.ui.setOpen("copyStudy", true),
  },

  // Study tabs (the title bar); a browser keeps ⌘T, ⌘W and ⇧⌘T for its own tabs.
  {
    id: "tab.new",
    label: "New tab",
    tab: null,
    group: "Tabs",
    icon: "plus",
    shortcut: { desktop: ["mod+t"] },
    keywords: "open another study tab",
    offered: hasTabs,
    run: (c) => void c.exec({ cmd: "tab.open" }),
  },
  {
    id: "tab.close",
    label: "Close tab",
    tab: null,
    group: "Tabs",
    icon: "x",
    shortcut: { desktop: ["mod+w"] },
    offered: hasTabs,
    run: (c) => {
      if (c.tabs !== null) c.app.closeTab(c.tabs.shown.id)
    },
  },
  {
    id: "tab.reopen",
    label: "Reopen closed tab",
    tab: null,
    group: "Tabs",
    icon: "rotate-ccw",
    shortcut: { desktop: ["mod+shift+t"] },
    offered: hasTabs,
    disabledReason: (c) => (c.tabs?.canReopen === true ? null : "No tab has been closed."),
    run: (c) => void c.exec({ cmd: "tab.reopen" }),
  },
  {
    id: "app.projects",
    label: "Projects",
    tab: null,
    group: "Tabs",
    icon: "folder",
    shortcut: { desktop: ["mod+shift+o"] },
    keywords: "lobby start recent open project library home",
    tooltip: "Your projects, to open again or start a new one",
    offered: hasTabs,
    // The lobby is the page of a tab with nothing in it: show one, or open one.
    run: (c) => {
      if (c.tabs === null) return
      const blank = lobbyTab(c.tabs)
      void c.exec(blank === null ? { cmd: "tab.open" } : { cmd: "tab.switch", tab: blank.id })
    },
  },
  tabStep(1, "Next tab", "arrowright"),
  tabStep(-1, "Previous tab", "arrowleft"),

  // Palette and shortcuts only
  {
    id: "edit.undo",
    label: "Undo",
    tab: null,
    group: "Edit",
    icon: "undo",
    shortcut: "mod+z",
    says: (c) => historyLabelOf("undo", c.snap),
    disabledReason: (c) => {
      if (c.snap?.canUndo === true) return null
      // A study opened from a file lists its history, but undo reaches back only to the opening.
      return (c.snap?.history.length ?? 0) > 0
        ? "Changes saved before the study was opened can't be undone."
        : "Nothing to undo."
    },
    run: (c) => void c.exec({ cmd: "history.undo" }),
  },
  {
    id: "edit.redo",
    label: "Redo",
    tab: null,
    group: "Edit",
    icon: "redo",
    // Ctrl+Shift+Z is SolidWorks' Previous View: off a Mac it must never redo a study change.
    shortcut: { mac: ["mod+shift+z"], other: ["mod+y"] },
    says: (c) => historyLabelOf("redo", c.snap),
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
    id: "view.normal",
    label: "Normal to",
    tab: null,
    group: "View",
    icon: "normal-to",
    shortcut: { all: ["8"], desktop: ["mod+8"] },
    keywords: "look straight at face perpendicular flip square",
    tooltip:
      "Look straight at the selected faces; again turns to the other side. With nothing selected, the nearest standard view.",
    disabledReason: needGeometry,
    run: (c) => {
      const look = selectedLook(c)
      c.ui.askView({ kind: "normal", normal: look?.normal ?? null, at: look?.at ?? null })
    },
  },
  {
    id: "view.zoomSelection",
    label: "Zoom to selection",
    tab: null,
    group: "View",
    icon: "zoom-to",
    keywords: "frame focus fit selected faces",
    disabledReason: (c) =>
      needGeometry(c) ?? (selectedFaces(c).length > 0 ? null : "Select a face first."),
    run: (c) => {
      const look = selectedLook(c)
      if (look !== null) c.ui.askView({ kind: "frame", at: look.at, radius: look.radius })
    },
  },
  {
    id: "view.previous",
    label: "Previous view",
    tab: null,
    group: "View",
    icon: "history",
    // SolidWorks' chord off a Mac. There ⇧⌘Z is redo, so Previous View is ⌥⌘Z, which nothing
    // in macOS or the browser takes.
    shortcut: { mac: ["mod+alt+z"], other: ["mod+shift+z"] },
    keywords: "back undo view camera",
    tooltip: "Back to the view before the last change, up to ten views back.",
    disabledReason: needGeometry,
    run: (c) => c.ui.askView({ kind: "previous" }),
  },
  {
    id: "view.menu",
    label: "Shortcut menu",
    tab: null,
    group: "View",
    icon: "ellipsis",
    // Windows' own key for a right-click menu, as SolidWorks takes it.
    shortcut: "shift+f10",
    keywords: "right click context menu keyboard",
    tooltip: "The right-click menu for the hovered or selected faces.",
    disabledReason: needGeometry,
    run: (c) => c.app.openViewMenu(),
  },
  upCmd("+Z", "Z up"),
  upCmd("+Y", "Y up"),
  navCmd("middleRotate"),
  navCmd("middlePan"),
  navCmd("rightRotate"),
  {
    id: "view.zoomCentre",
    label: "Zoom about screen centre",
    tab: null,
    group: "View",
    icon: "search",
    keywords: "wheel zoom pointer cursor",
    tooltip: "The wheel zooms about the middle of the view instead of the pointer",
    active: (c) => c.ui.zoomAboutCentre,
    run: (c) => c.ui.toggle("zoomAboutCentre"),
  },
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
    id: "proposal.accept",
    label: "Accept proposal",
    tab: null,
    group: "Agents",
    icon: "check",
    keywords: "approve agent claude setup",
    disabledReason: noProposal,
    run: (c) => {
      const p = pendingProposal(c.snap)
      if (p !== null) void c.exec({ cmd: "proposal.accept", id: p.id })
    },
  },
  {
    id: "proposal.reject",
    label: "Reject proposal",
    tab: null,
    group: "Agents",
    icon: "x",
    keywords: "decline agent claude setup",
    disabledReason: noProposal,
    // The panel asks for the optional reason before anything is sent.
    run: (c) => {
      const p = pendingProposal(c.snap)
      if (p !== null) c.ui.askRejectReason(p.id)
    },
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
    id: "app.settings",
    label: "Settings",
    tab: null,
    group: "App",
    icon: "safety-factor",
    keywords: "company standards preferences safety factor materials",
    run: (c) => c.ui.setOpen("settings", true),
  },
  {
    id: "app.checkUpdates",
    label: "Check for updates",
    tab: null,
    group: "App",
    icon: "circle-arrow-down",
    keywords: "update upgrade version new release latest download",
    offered: (c) => c.app.checkForUpdates !== null,
    run: (c) => c.app.checkForUpdates?.(),
  },
  {
    id: "app.shortcuts",
    label: "Keyboard shortcuts",
    tab: null,
    group: "App",
    icon: "keyboard",
    shortcut: "?",
    keywords: "keys help mouse gestures",
    run: (c) => c.ui.setOpen("shortcuts", !c.ui.shortcutsOpen),
  },
] as const satisfies readonly CommandSpec[]

/** Every command's id, checked at compile time: `runCommand("fixture.advisr")` does not build. */
export type CommandId = (typeof COMMANDS)[number]["id"]

/** The registry as plain specs, for the menus and the palette that list every command. */
/** A command that sends a session command waits, first, for that command's earlier steps. */
const withPrerequisites = (spec: CommandSpec): CommandSpec => {
  const sends = spec.sends
  if (sends === undefined) return spec
  const own = spec.disabledReason
  return {
    ...spec,
    disabledReason: (c) => missingFor(sends, c.snap) ?? own?.(c) ?? null,
  }
}

export const COMMAND_SPECS: readonly CommandSpec[] = COMMANDS.map(withPrerequisites)

const BY_ID = new Map<string, CommandSpec>(COMMAND_SPECS.map((c) => [c.id, c]))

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

/** The command's chords where it runs (or `where`). */
export const chordsOf = (cmd: CommandSpec, where: Where = HERE): readonly string[] =>
  chordsOn(cmd.shortcut, where)

/** The chord menus show for the command, if it has one here. */
export const chordOf = (cmd: CommandSpec, where: Where = HERE): string | undefined =>
  chordsOf(cmd, where)[0]

/** `{ shortcut }` for a menu row when the command has a chord here, else nothing. */
export function shortcutOf(cmd: CommandSpec): { readonly shortcut?: string } {
  const chord = chordOf(cmd)
  return chord === undefined ? {} : { shortcut: chord }
}

/** One printed character that is not a letter or digit: "?", "/", "[". */
const SYMBOL = /^[^\p{L}\p{N}\s]$/u

/** Match a keyboard event against command shortcuts. */
export function matchShortcut(e: KeyboardEvent, where: Where = HERE): CommandSpec | undefined {
  const mod = e.metaKey || e.ctrlKey
  const key = chordKey(e)
  // A symbol's character already says whether Shift made it ("?" is Shift+/ on one keyboard and a
  // key of its own on another), so its chord names the character and Shift is not compared.
  const symbol = SYMBOL.test(key)
  const matches = (chord: string) => {
    const parts = chord.split("+")
    return (
      parts.at(-1) === key &&
      parts.includes("mod") === mod &&
      (symbol || parts.includes("shift") === e.shiftKey) &&
      parts.includes("alt") === e.altKey
    )
  }
  return COMMAND_SPECS.find((c) => chordsOf(c, where).some(matches))
}
