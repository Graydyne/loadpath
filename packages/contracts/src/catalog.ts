import { Result, Schema } from "effect"
import {
  AgentsPauseSchema,
  StudyCancelSchema,
  StudyApplySchema,
  BearingLoadSchema,
  type Command,
  type CommandJson,
  type CommandName,
  ForceLoadSchema,
  GeometryHealSchema,
  GeometryImportSchema,
  GeometryQuerySchema,
  GravityLoadSchema,
  HistoryRedoSchema,
  HistoryUndoSchema,
  ItemRemoveSchema,
  ItemSuppressSchema,
  ItemUpdateSchema,
  LOAD_KINDS,
  MaterialAssignSchema,
  MaterialCustomSchema,
  MaterialLibrarySchema,
  MeshRefineSchema,
  MeshSetSchema,
  type MutatingCommand,
  type MutatingCommandName,
  type SessionCommandName,
  PressureLoadSchema,
  RemoteLoadSchema,
  ReportExportSchema,
  ResultsProbeSchema,
  ResultsRenderSchema,
  ResultsSummarySchema,
  SelectionNameSchema,
  SelectionRemoveSchema,
  StudyCheckSchema,
  StudyNewSchema,
  StudyOpenSchema,
  StudyRunSchema,
  StudySaveSchema,
  StudySetSchema,
  StudySweepSchema,
  SupportAddSchema,
  LoadAddSchema,
  ViewFocusSchema,
  ViewSetSchema,
  SelectionSetSchema,
} from "./commands"
import { decodeOrError } from "./decode"
import { type LoadpathError, type LoadpathErrorOf, loadpathError } from "./errors"
import { isRecord } from "./schema-util"
import { closestMatches, quoteList } from "./text"

type Variant<K extends CommandName> = Schema.Codec<Extract<Command, { readonly cmd: K }>, unknown>

/** A JSON Schema (draft 2020-12) object, self-contained (`$defs` inlined into the root). */
export type JsonSchemaObject = Readonly<Record<string, unknown>>

/**
 * What a command does to the session, which decides everything else about it: whether it is
 * recorded in history, whether it answers while a job runs, its MCP annotations.
 * - "setup": changes the study's setup and can be undone (the setup commands, undo and redo);
 * - "replace": swaps out the whole study or its geometry (geometry.import, study.open);
 * - "look": reads the study or its results; each answer is announced as a command.read event;
 * - "job": meshes and solves (study.run, study.sweep);
 * - "file": writes a file from the current study (study.save, report.export);
 * - "control": steers the session, not the study (agents.pause, study.cancel).
 */
export const ACCESSES = ["setup", "replace", "look", "job", "file", "control"] as const
export type Access = (typeof ACCESSES)[number]

/**
 * What a mutating command (one recorded in history, MutatingCommandSchema) may be. The types of
 * the two source tables below enforce it: a mutating command marked "look" does not compile.
 */
export type SetupAccess = Extract<Access, "setup" | "replace">

export interface CommandSpec {
  readonly name: CommandName
  /** One line, imperative, agent-actionable: what it does and when to use it. */
  readonly summary: string
  /**
   * What someone sending it is doing, as a short present-tense phrase for people watching an
   * agent: "adding a load", "looking at". Never names the command.
   */
  readonly doing: string
  readonly access: Access
  readonly jsonSchema: JsonSchemaObject
  readonly examples: readonly [CommandJson, ...CommandJson[]]
}

interface SpecSource<K extends CommandName, A extends Access> {
  readonly summary: string
  readonly doing: string
  readonly access: A
  readonly schema: Variant<K>
  /** Choose the variant schema to decode with, for precise errors on unions. */
  readonly pick?: (
    input: Readonly<Record<string, unknown>>,
  ) => Result.Result<Variant<K>, LoadpathError>
  readonly examples: readonly [CommandJson, ...CommandJson[]]
}

const LOAD_VARIANTS: Readonly<Record<(typeof LOAD_KINDS)[number], Variant<"load.add">>> = {
  force: ForceLoadSchema,
  pressure: PressureLoadSchema,
  gravity: GravityLoadSchema,
  bearing: BearingLoadSchema,
  remote: RemoteLoadSchema,
}

/** The first load.add example, also shown in decode errors. */
const LOAD_EXAMPLE: CommandJson = {
  cmd: "load.add",
  kind: "force",
  target: "face.top",
  value: "500 N",
  direction: "-Z",
}

const isLoadKind = (k: unknown): k is (typeof LOAD_KINDS)[number] =>
  typeof k === "string" && (LOAD_KINDS as readonly string[]).includes(k)

const SETUP_SOURCES = {
  "geometry.import": {
    summary:
      "Load a STEP file as the study geometry; derives named holes, bosses and planar faces and re-matches existing selections, supports and loads to the new geometry.",
    doing: "opening a part",
    access: "replace",
    schema: GeometryImportSchema,
    examples: [
      { cmd: "geometry.import", path: "bracket.step" },
      { cmd: "geometry.import", path: "/Users/maya/parts/l-bracket.step" },
    ],
  },
  "selection.name": {
    summary:
      'Give a set of faces a reusable name (e.g. "holes.mount") so later commands can target it as "holes.mount", "holes.mount[*]" or "holes.mount[0]"; names survive geometry changes.',
    doing: "naming faces",
    access: "setup",
    schema: SelectionNameSchema,
    examples: [
      {
        cmd: "selection.name",
        name: "holes.mount",
        target: { query: { kind: "hole", smallest: 2 } },
      },
      { cmd: "selection.name", name: "faces.clamp", target: { faces: ["f3", "f7"] } },
      { cmd: "selection.name", name: "holes.outer", target: { names: ["hole1", "hole3"] } },
      { cmd: "selection.name", name: "base.top", target: { query: ">Z[-2]" } },
    ],
  },
  "selection.remove": {
    summary:
      "Delete a named set. Refused while a support, load or refinement targets it: retarget or remove those first.",
    doing: "removing a named set",
    access: "setup",
    schema: SelectionRemoveSchema,
    examples: [{ cmd: "selection.remove", name: "holes.mount" }],
  },
  "study.new": {
    summary:
      "Start over on the same part: clear named sets, material, supports, loads, refinements, mesh settings, criteria and name in one undoable step (geometry and history stay).",
    doing: "starting a study",
    access: "setup",
    schema: StudyNewSchema,
    examples: [{ cmd: "study.new" }],
  },
  "material.assign": {
    summary:
      "Set the part's linear elastic material from the library (al-6061-t6, steel-a36, pla, ...) or from custom E, nu, density and yield values.",
    doing: "assigning a material",
    access: "setup",
    schema: MaterialAssignSchema,
    pick: (input) =>
      "custom" in input
        ? Result.succeed(MaterialCustomSchema)
        : Result.succeed(MaterialLibrarySchema),
    examples: [
      { cmd: "material.assign", material: "al-6061-t6" },
      {
        cmd: "material.assign",
        custom: { name: "Delrin", E: "3.1 GPa", nu: 0.35, density: "1.41 g/cm^3", yield: "70 MPa" },
      },
    ],
  },
  "support.add": {
    summary:
      'Hold faces in place: "fixed" (no movement), "sliding" (no movement normal to the face), or "pinned" (a hole that may only rotate about its axis). Returns the new item id.',
    doing: "adding a fixture",
    access: "setup",
    schema: SupportAddSchema,
    examples: [
      { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
      {
        cmd: "support.add",
        kind: "fixed",
        target: { query: { kind: "hole", smallest: 2 } },
        name: "Bolt holes",
      },
      { cmd: "support.add", kind: "pinned", target: "hole2" },
      { cmd: "support.add", kind: "sliding", target: "face.bottom" },
    ],
  },
  "load.add": {
    summary:
      'Apply a load: "force" on faces, "pressure" normal to faces, "gravity" on the whole part, "bearing" on a hole, or "remote" force acting at a point; values need units ("500 N", "2 MPa", "5 kg"). Returns the new item id.',
    doing: "adding a load",
    access: "setup",
    schema: LoadAddSchema,
    pick: (input) => {
      const kind = input["kind"]
      if (isLoadKind(kind)) return Result.succeed(LOAD_VARIANTS[kind])
      const suggestion =
        typeof kind === "string" ? closestMatches(kind, LOAD_KINDS, 1)[0] : undefined
      return Result.fail(
        loadpathError(
          "InvalidCommand",
          kind === undefined
            ? 'Invalid load.add command: field "kind" is required.'
            : `Invalid load.add command: field "kind" is ${JSON.stringify(kind)}, which is not a load kind${suggestion === undefined ? "" : `; did you mean "${suggestion}"?`}`,
          `Set "kind" to one of ${quoteList(LOAD_KINDS)}. Example of a valid load.add command: ${JSON.stringify(LOAD_EXAMPLE)}`,
          { path: ["kind"] },
        ),
      )
    },
    examples: [
      LOAD_EXAMPLE,
      { cmd: "load.add", kind: "pressure", target: "face.top", value: "2 MPa" },
      { cmd: "load.add", kind: "bearing", target: "hole2", value: "1 kN", direction: "-Z" },
      { cmd: "load.add", kind: "force", target: "face.top", value: "5 kg", direction: "-Z" },
      { cmd: "load.add", kind: "gravity", value: "9.81 m/s^2", direction: "-Z" },
      {
        cmd: "load.add",
        kind: "remote",
        target: "face.+X",
        value: "200 N",
        direction: "-Z",
        point: [80, 20, 5],
      },
    ],
  },
  "mesh.set": {
    summary:
      'Set the global mesh size: "auto" (recommended default), "coarse", "medium", "fine", or an element size like "2 mm".',
    doing: "setting the mesh",
    access: "setup",
    schema: MeshSetSchema,
    examples: [
      { cmd: "mesh.set", size: "auto" },
      { cmd: "mesh.set", size: "fine" },
      { cmd: "mesh.set", size: "1.5 mm" },
    ],
  },
  "mesh.refine": {
    summary:
      'Mesh selected faces finer (holes, fillets, stress hot spots) with a local element size, or everything inside a ball with {"around": {"center": [x, y, z], "radius": "5 mm"}}; returns the new refinement item id.',
    doing: "refining the mesh",
    access: "setup",
    schema: MeshRefineSchema,
    examples: [
      { cmd: "mesh.refine", target: "hole1", size: "0.5 mm" },
      { cmd: "mesh.refine", around: { center: [30, 5, 5], radius: "5 mm" }, size: "0.5 mm" },
    ],
  },
  "study.set": {
    summary:
      "Set the study name, analysis type (this build solves static only) and that type's pass/fail criteria; static's are targetSafetyFactor and maxDisplacement.",
    doing: "changing study settings",
    access: "setup",
    schema: StudySetSchema,
    examples: [
      {
        cmd: "study.set",
        targetSafetyFactor: 2,
        maxDisplacement: "0.5 mm",
        name: "Bracket static",
      },
      { cmd: "study.set", maxDisplacement: null },
      { cmd: "study.set", analysis: { type: "static" } },
    ],
  },
  "item.update": {
    summary:
      "Change fields of an existing support, load or refinement by id (e.g. its value, target or direction) without recreating it.",
    doing: "editing an item",
    access: "setup",
    schema: ItemUpdateSchema,
    examples: [
      { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
      { cmd: "item.update", id: "support-1", patch: { kind: "pinned" } },
      { cmd: "item.update", id: "load-1", patch: { target: "hole2", direction: "+X" } },
    ],
  },
  "item.remove": {
    summary: "Delete a support, load or refinement by id.",
    doing: "deleting an item",
    access: "setup",
    schema: ItemRemoveSchema,
    examples: [{ cmd: "item.remove", id: "load-2" }],
  },
  "item.suppress": {
    summary:
      "Temporarily exclude (suppressed: true) or re-include (false) a support, load or refinement in the solve while keeping it in the study.",
    doing: "suppressing an item",
    access: "setup",
    schema: ItemSuppressSchema,
    examples: [{ cmd: "item.suppress", id: "load-2", suppressed: true }],
  },
} satisfies { readonly [K in MutatingCommandName]: SpecSource<K, SetupAccess> }

const stepPrefix = (index: number, cmd: string): string => `commands[${index}] (${cmd}): `

/**
 * The error of step `index` of a study.apply: the step's own code and fix, its message prefixed
 * with where it happened, and `details.step` and `details.cmd` set, so every client can name the
 * failing command.
 */
export const stepError = (error: LoadpathError, index: number, cmd: string): LoadpathError => {
  const details = error.details
  const step = { step: index, cmd }
  return loadpathError(
    error._tag,
    `${stepPrefix(index, cmd)}${error.message}`,
    error.fix,
    isRecord(details)
      ? { ...details, ...step }
      : details === undefined
        ? step
        : { ...step, details },
  )
}

/** The failing step of a study.apply error, with the step's own message; null for other errors. */
export const applyStepOf = (
  error: LoadpathError,
): { readonly index: number; readonly cmd: string; readonly message: string } | null => {
  const details = error.details
  if (!isRecord(details)) return null
  const { step, cmd } = details
  if (typeof step !== "number" || typeof cmd !== "string") return null
  const prefix = stepPrefix(step, cmd)
  const message = error.message.startsWith(prefix)
    ? error.message.slice(prefix.length)
    : error.message
  return { index: step, cmd, message }
}

/** Decode each study.apply step on its own, so an error names the step and is as precise as decodeCommand's. */
const applySteps = (commands: unknown): Result.Result<void, LoadpathError> => {
  if (!Array.isArray(commands)) return Result.void
  for (const [index, step] of commands.entries()) {
    const decoded = decodeCommand(step)
    const cmd = isRecord(step) && typeof step["cmd"] === "string" ? step["cmd"] : "?"
    if (Result.isFailure(decoded)) return Result.fail(stepError(decoded.failure, index, cmd))
    if (!isSetupCommandName(decoded.success.cmd)) {
      return Result.fail(
        stepError(
          loadpathError(
            "InvalidCommand",
            `study.apply takes setup commands only, and ${cmd} is not one. Nothing was applied.`,
            `Send ${cmd} on its own. Setup commands: ${SETUP_COMMAND_NAMES.join(", ")}.`,
          ),
          index,
          cmd,
        ),
      )
    }
  }
  return Result.void
}

/** Every other command: reads, jobs, files, history moves and session control. */
const SESSION_SOURCES = {
  "geometry.query": {
    summary:
      'Find geometry by name, ids or a query (kind, diameter, area, normal, near a point, largest N, or a CadQuery-style string such as ">Z[-2]") and get stable names with area, normal, centroid and diameter; omit target to list all features.',
    doing: "looking at",
    access: "look",
    schema: GeometryQuerySchema,
    examples: [
      { cmd: "geometry.query", query: { kind: "hole" } },
      { cmd: "geometry.query", target: "hole1" },
      { cmd: "geometry.query", query: { kind: "hole", diameter: "6.5 mm ± 0.5 mm", smallest: 2 } },
      { cmd: "geometry.query", query: { kind: "face", near: [30, 2.5, 30], count: 1 } },
      { cmd: "geometry.query", query: "%CYLINDER and |Z" },
      { cmd: "geometry.query", target: { faces: ["f5"] } },
      { cmd: "geometry.query" },
    ],
  },
  "study.check": {
    summary:
      "Run pre-solve checks (missing material, supports or loads, under-constrained or free bodies, unresolved selections, suspicious magnitudes) and return problems with fixes and the setup in words; with expect, the request's facts, also every way the setup differs from them.",
    doing: "checking the study",
    access: "look",
    schema: StudyCheckSchema,
    examples: [
      { cmd: "study.check" },
      {
        cmd: "study.check",
        expect: {
          loads: [{ kind: "force", value: "1 kN", direction: "+Y", on: "hole2" }],
          held: [{ on: "hole1" }, { on: "hole3" }],
          material: "al-6061-t6",
          targetSafetyFactor: 2,
        },
      },
      {
        cmd: "study.check",
        expect: {
          loads: [{ kind: "pressure", value: "50 psi", on: "face.top" }],
          held: [{ on: { query: { kind: "hole", normal: "+Z" } }, kind: "fixed" }],
          maxDisplacement: "0.5 mm",
        },
      },
    ],
  },
  "study.run": {
    summary:
      "Mesh and solve the study (refuses while study.check reports errors); progress streams as events and the result is read with results.summary.",
    doing: "running the study",
    access: "job",
    schema: StudyRunSchema,
    examples: [{ cmd: "study.run" }],
  },
  "results.summary": {
    summary:
      "Get the verdict, quality checks, peak stress, displacement, safety factor and reactions of the last run as JSON; always includes the quality block.",
    doing: "reading the results",
    access: "look",
    schema: ResultsSummarySchema,
    examples: [{ cmd: "results.summary" }],
  },
  "results.probe": {
    summary:
      "Read result values at a point [x, y, z] (interpolated) or over selected faces (min, max, mean).",
    doing: "probing",
    access: "look",
    schema: ResultsProbeSchema,
    examples: [
      { cmd: "results.probe", at: "hole1" },
      { cmd: "results.probe", at: [10, 0, 5] },
      { cmd: "results.probe", at: { query: { kind: "face", near: [15, 20, 5], count: 1 } } },
    ],
  },
  "results.render": {
    summary:
      "Render a PNG of a result contour (vonMises, displacement, safetyFactor), the mesh, or the setup, from a chosen view; for agents that can see images.",
    doing: "drawing the results",
    access: "look",
    schema: ResultsRenderSchema,
    examples: [
      { cmd: "results.render", field: "vonMises", view: "iso" },
      { cmd: "results.render", field: "setup", view: "iso", width: 1000, height: 650 },
      { cmd: "results.render", field: "displacement", view: "-Y", deformed: 200 },
      { cmd: "results.render", field: "safetyFactor" },
    ],
  },
  "study.sweep": {
    summary:
      "Re-run the study for each value of one parameter (an item field or a SolidCraft parameter) and return a table of results; limited by the user's sweep size limit.",
    doing: "running a sweep",
    access: "job",
    schema: StudySweepSchema,
    examples: [
      {
        cmd: "study.sweep",
        parameter: { item: "load-1", field: "value" },
        values: ["250 N", "500 N", "750 N"],
      },
    ],
  },
  "report.export": {
    summary:
      "Write a report with setup (and who created each item), results, quality checks and verdict to an HTML, PDF or Word (docx) file; show: true opens it in the app.",
    doing: "exporting the report",
    access: "file",
    schema: ReportExportSchema,
    examples: [
      { cmd: "report.export", path: "bracket-report.html", format: "html" },
      { cmd: "report.export", path: "bracket-report.pdf", format: "pdf" },
      { cmd: "report.export", path: "bracket-report.docx", format: "docx" },
      { cmd: "report.export", format: "pdf", show: true },
    ],
  },
  "study.save": {
    summary: "Save the study to a diffable *.loadpath.json file.",
    doing: "saving the study",
    access: "file",
    schema: StudySaveSchema,
    examples: [{ cmd: "study.save", path: "bracket.loadpath.json" }, { cmd: "study.save" }],
  },
  "geometry.heal": {
    summary:
      "Opt in to shape healing of the current part: close small gaps and remove sliver faces and tiny edges within a tolerance, write <name>.healed.step next to the study and import it, with a before/after summary. Refused if the result is not a watertight solid or its volume moves by more than 1%. Use it when the import report lists gaps, slivers or tiny edges and meshing fails.",
    doing: "healing the part",
    access: "replace",
    schema: GeometryHealSchema,
    examples: [{ cmd: "geometry.heal" }, { cmd: "geometry.heal", tolerance: "0.01 mm" }],
  },
  "study.open": {
    summary:
      "Open a *.loadpath.json study, reload its geometry and re-match its selections, reporting anything that moved or was lost.",
    doing: "opening a study",
    access: "replace",
    schema: StudyOpenSchema,
    examples: [{ cmd: "study.open", path: "bracket.loadpath.json" }],
  },
  "history.undo": {
    summary:
      'Undo the last study change, the last N ("steps"), or every change back to and including a history entry ("to": "h-4"), as one step.',
    doing: "undoing a change",
    access: "setup",
    schema: HistoryUndoSchema,
    examples: [
      { cmd: "history.undo" },
      { cmd: "history.undo", steps: 3 },
      { cmd: "history.undo", to: "h-4" },
    ],
  },
  "history.redo": {
    summary:
      'Redo the last undone study change, the next N ("steps"), or every undone change up to and including a history entry ("to": "h-6"), as one step.',
    doing: "redoing a change",
    access: "setup",
    schema: HistoryRedoSchema,
    examples: [{ cmd: "history.redo" }, { cmd: "history.redo", steps: 2 }],
  },
  "agents.pause": {
    summary:
      "Pause (true) or resume (false) every agent on this session: while paused, agent commands fail with AgentsPaused and people keep working. Only a person can send it.",
    doing: "pausing agents",
    access: "control",
    schema: AgentsPauseSchema,
    examples: [
      { cmd: "agents.pause", paused: true },
      { cmd: "agents.pause", paused: false },
    ],
  },
  "study.cancel": {
    summary:
      "Cancel the running study.run or study.sweep: the mesher and solver stop, and the study and its last results stay as they were. Allowed while a run is in progress; fails with NothingToCancel when none is.",
    doing: "cancelling the run",
    access: "control",
    schema: StudyCancelSchema,
    examples: [{ cmd: "study.cancel" }],
  },
  "study.apply": {
    summary:
      "Apply setup commands as one change, all or nothing: one undo step takes them all back, and if any fails nothing changes and the error names commands[i]. dryRun answers without changing the study.",
    doing: "changing the setup",
    access: "setup",
    schema: StudyApplySchema,
    pick: (input) => Result.map(applySteps(input["commands"]), () => StudyApplySchema),
    examples: [
      {
        cmd: "study.apply",
        commands: [
          { cmd: "material.assign", material: "al-6061-t6" },
          { cmd: "support.add", kind: "fixed", target: "hole1" },
        ],
      },
      {
        cmd: "study.apply",
        commands: [{ cmd: "item.update", id: "load-1", patch: { value: "750 N" } }],
        dryRun: true,
      },
    ],
  },
  "view.focus": {
    summary:
      'Show the user a spot in the Loadpath app: its camera eases there and your cursor points at it, unless the user moved the camera in the last few seconds (then it stays, and the reply says so). target "weakest" is where the part is weakest; also "max", an item id or a selector. Or view: a standard view ("iso", "front", ..., "fit"). Answers even when no app is open. Changes nothing in the study.',
    doing: "showing you",
    access: "look",
    schema: ViewFocusSchema,
    examples: [
      { cmd: "view.focus", target: "weakest" },
      { cmd: "view.focus", target: "hole1" },
      { cmd: "view.focus", target: "load-1" },
      { cmd: "view.focus", target: { query: { kind: "hole", largest: 1 } } },
      { cmd: "view.focus", view: "top" },
    ],
  },
  "view.set": {
    summary:
      "Set how the user's Loadpath app draws the results, as its menus do: the plot (vonMises, displacement, safetyFactor, or null), the deformed shape and its animation, the mesh, colour map, bands, feature edges, probe markers ([] clears them) and the verdict's checks list. Answers even when no app is open. Changes nothing in the study.",
    doing: "changing the view",
    access: "control",
    schema: ViewSetSchema,
    examples: [
      { cmd: "view.set", plot: "safetyFactor" },
      { cmd: "view.set", deformed: true, animate: true },
      { cmd: "view.set", plot: null },
      { cmd: "view.set", meshView: true, colormap: "turbo", banded: true },
      { cmd: "view.set", probes: [], verdictDetails: true },
    ],
  },
  "selection.set": {
    summary:
      'Select faces in the user\'s Loadpath app, as if they had picked them: a selector ("hole1", a query), an item id or "weakest". The user sees them highlighted, and an editor they open next starts from them. Answers even when no app is open. Changes nothing in the study.',
    doing: "selecting faces",
    access: "control",
    schema: SelectionSetSchema,
    examples: [
      { cmd: "selection.set", target: "hole1" },
      { cmd: "selection.set", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "selection.set", target: "load-1" },
    ],
  },
} satisfies { readonly [K in SessionCommandName]: SpecSource<K, Access> }

const SOURCES = { ...SETUP_SOURCES, ...SESSION_SOURCES }
type Sources = typeof SOURCES

const COMMAND_NAMES = Object.keys(SOURCES) as readonly CommandName[]

/** Fully inlined JSON Schema: MCP clients handle `$ref` unevenly. */
const toJsonSchema = (schema: Schema.Top): JsonSchemaObject => {
  const document = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
    referencePolicy: () => undefined,
  })
  const definitions = document.definitions
  return Object.keys(definitions).length === 0
    ? { ...document.schema }
    : { ...document.schema, $defs: definitions }
}

/** Every command with its summary, JSON Schema and examples. MCP tools and docs are generated from it. */
export const commandCatalog: readonly CommandSpec[] = COMMAND_NAMES.map((name) => {
  const source: SpecSource<CommandName, Access> = SOURCES[name]
  return {
    name,
    summary: source.summary,
    doing: source.doing,
    access: source.access,
    jsonSchema: toJsonSchema(source.schema),
    examples: source.examples,
  }
})

const SPECS = new Map(commandCatalog.map((spec) => [spec.name, spec]))

/** One command's catalog entry. */
export const commandSpec = (name: CommandName): CommandSpec => {
  const spec = SPECS.get(name)
  // Every name is a key of SOURCES, so the catalog has every command.
  if (spec === undefined) throw new Error(`No catalog entry for ${name}`)
  return spec
}

export const accessOf = (name: CommandName): Access => SOURCES[name].access

const isCommandName = (s: string): s is CommandName => s in SOURCES

/** The commands recorded in history: the keys of the setup table, so the union and it agree. */
export const MUTATING_COMMAND_NAMES = Object.keys(SETUP_SOURCES) as readonly MutatingCommandName[]

/** The commands study.apply folds: every mutating command but geometry.import, which reads a file. */
export const SETUP_COMMAND_NAMES = MUTATING_COMMAND_NAMES.filter((n) => n !== "geometry.import")

const isSetupCommandName = (s: string): boolean => s !== "geometry.import" && s in SETUP_SOURCES

/** True for the name of a command that changes the study (what study_apply accepts). */
export const isMutatingCommandName = (s: unknown): s is MutatingCommandName =>
  typeof s === "string" && s in SETUP_SOURCES

export const isMutating = (command: Command): command is MutatingCommand =>
  isMutatingCommandName(command.cmd)

/** Commands that only look at the study; each answer is announced as a command.read event. */
export type LookCommandName = {
  readonly [K in CommandName]: Sources[K]["access"] extends "look" ? K : never
}[CommandName]

export const LOOK_COMMANDS = COMMAND_NAMES.filter(
  (n) => SOURCES[n].access === "look",
) as unknown as readonly [LookCommandName, ...LookCommandName[]]

/** Which commands still answer while a long job (import, open, run, sweep) runs. */
const DURING_JOB: { readonly [A in Access]: boolean } = {
  look: true,
  file: true,
  control: true,
  setup: false,
  replace: false,
  job: false,
}

/** True when `name` answers while a job runs: it neither changes the study nor starts a job. */
export const allowedDuringJob = (name: CommandName): boolean => DURING_JOB[SOURCES[name].access]

/** The commands that answer during a job, as the Busy error's fix lists them. */
export const readsDuringJobText = (): string => COMMAND_NAMES.filter(allowedDuringJob).join(", ")

/**
 * The MCP annotation category of a tool (see packages/mcp tool.ts):
 * - "read": looks only (read-only, idempotent);
 * - "compute": runs the mesher and solver, or steers a run; the setup never changes (additive,
 *   idempotent);
 * - "change": edits the study locally; history_undo and redo take every edit back, so it is not
 *   destructive (not idempotent: each call is a new history entry);
 * - "replace": swaps out the open study or its geometry (destructive, not idempotent);
 * - "write": writes a file, overwriting one that exists (destructive, idempotent).
 */
export type McpCategory = "read" | "compute" | "change" | "replace" | "write"

export const MCP_CATEGORY: { readonly [A in Access]: McpCategory } = {
  look: "read",
  job: "compute",
  control: "compute",
  setup: "change",
  replace: "replace",
  file: "write",
}

/** The MCP annotation category of the tool that sends `name`. */
export const mcpCategory = (name: CommandName): McpCategory => MCP_CATEGORY[SOURCES[name].access]

/** The error for a command name that is not one, with the closest names. */
export const unknownCommandError = (name: string): LoadpathErrorOf<"UnknownCommand"> => {
  const suggestions = closestMatches(name, COMMAND_NAMES)
  return loadpathError(
    "UnknownCommand",
    `"${name}" is not a Loadpath command${suggestions.length > 0 ? `; did you mean ${quoteList(suggestions)}?` : "."}`,
    `Use one of: ${COMMAND_NAMES.join(", ")}.`,
    { path: ["cmd"], suggestions },
  )
}

const NOT_AN_OBJECT_FIX = `Send a JSON object with a "cmd" field, e.g. ${JSON.stringify(LOAD_EXAMPLE)}. Commands: ${COMMAND_NAMES.join(", ")}.`

/**
 * Decode an untrusted command. Errors name the offending field and include a valid example of
 * that command, so an agent can correct itself in one step.
 */
export const decodeCommand = (input: unknown): Result.Result<Command, LoadpathError> => {
  if (!isRecord(input)) {
    return Result.fail(
      loadpathError("InvalidCommand", "A command must be a JSON object.", NOT_AN_OBJECT_FIX),
    )
  }
  const cmd = input["cmd"]
  if (typeof cmd !== "string") {
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        cmd === undefined ? 'The command has no "cmd" field.' : '"cmd" must be a string.',
        NOT_AN_OBJECT_FIX,
        { path: ["cmd"] },
      ),
    )
  }
  if (!isCommandName(cmd)) return Result.fail(unknownCommandError(cmd))
  const source: SpecSource<CommandName, Access> = SOURCES[cmd]
  const schema = source.pick === undefined ? Result.succeed(source.schema) : source.pick(input)
  return Result.flatMap(schema, (s: Variant<CommandName>) =>
    decodeOrError(s, input, {
      what: `${cmd} command`,
      code: "InvalidCommand",
      example: source.examples[0],
    }),
  )
}
