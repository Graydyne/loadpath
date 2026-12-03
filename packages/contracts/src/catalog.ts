import { Result, Schema } from "effect"
import {
  AgentsPauseSchema,
  StudyCancelSchema,
  BearingLoadSchema,
  type Command,
  type CommandJson,
  type CommandName,
  ForceLoadSchema,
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
} from "./commands"
import { decodeOrError } from "./decode"
import { type LoadpathError, loadpathError } from "./errors"
import { isRecord } from "./schema-util"
import { closestMatches, quoteList } from "./text"

type Variant<K extends CommandName> = Schema.Codec<Extract<Command, { readonly cmd: K }>, unknown>

/** A JSON Schema (draft 2020-12) object, self-contained (`$defs` inlined into the root). */
export type JsonSchemaObject = Readonly<Record<string, unknown>>

export interface CommandSpec {
  readonly name: CommandName
  /** One line, imperative, agent-actionable: what it does and when to use it. */
  readonly summary: string
  /** True if the command changes the study and is recorded in undo history. */
  readonly mutating: boolean
  readonly jsonSchema: JsonSchemaObject
  readonly examples: readonly [CommandJson, ...CommandJson[]]
}

interface SpecSource<K extends CommandName> {
  readonly summary: string
  readonly mutating: boolean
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

const isLoadKind = (k: unknown): k is (typeof LOAD_KINDS)[number] =>
  typeof k === "string" && (LOAD_KINDS as readonly string[]).includes(k)

const SOURCES: { readonly [K in CommandName]: SpecSource<K> } = {
  "geometry.import": {
    summary:
      "Load a STEP file as the study geometry; derives named holes, bosses and planar faces and re-matches existing selections, supports and loads to the new geometry.",
    mutating: true,
    schema: GeometryImportSchema,
    examples: [
      { cmd: "geometry.import", path: "bracket.step" },
      { cmd: "geometry.import", path: "/Users/maya/parts/l-bracket.step" },
    ],
  },
  "selection.name": {
    summary:
      'Give a set of faces a reusable name (e.g. "holes.mount") so later commands can target it as "holes.mount", "holes.mount[*]" or "holes.mount[0]"; names survive geometry changes.',
    mutating: true,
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
    mutating: true,
    schema: SelectionRemoveSchema,
    examples: [{ cmd: "selection.remove", name: "holes.mount" }],
  },
  "study.new": {
    summary:
      "Start over on the same part: clear named sets, material, supports, loads, refinements, mesh settings, criteria and name in one undoable step (geometry and history stay).",
    mutating: true,
    schema: StudyNewSchema,
    examples: [{ cmd: "study.new" }],
  },
  "material.assign": {
    summary:
      "Set the part's linear elastic material from the library (al-6061-t6, steel-a36, pla, ...) or from custom E, nu, density and yield values.",
    mutating: true,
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
    mutating: true,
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
    mutating: true,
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
          `Set "kind" to one of ${quoteList(LOAD_KINDS)}. Example of a valid load.add command: ${JSON.stringify(SOURCES["load.add"].examples[0])}`,
          { path: ["kind"] },
        ),
      )
    },
    examples: [
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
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
    mutating: true,
    schema: MeshSetSchema,
    examples: [
      { cmd: "mesh.set", size: "auto" },
      { cmd: "mesh.set", size: "fine" },
      { cmd: "mesh.set", size: "1.5 mm" },
    ],
  },
  "mesh.refine": {
    summary:
      "Mesh selected faces finer (holes, fillets, stress hot spots) with a local element size; returns the new refinement item id.",
    mutating: true,
    schema: MeshRefineSchema,
    examples: [{ cmd: "mesh.refine", target: "hole1", size: "0.5 mm" }],
  },
  "study.set": {
    summary:
      "Set the study name and pass/fail criteria: minimum safety factor (targetSafetyFactor) and maximum displacement (maxDisplacement).",
    mutating: true,
    schema: StudySetSchema,
    examples: [
      {
        cmd: "study.set",
        targetSafetyFactor: 2,
        maxDisplacement: "0.5 mm",
        name: "Bracket static",
      },
      { cmd: "study.set", maxDisplacement: null },
    ],
  },
  "item.update": {
    summary:
      "Change fields of an existing support, load or refinement by id (e.g. its value, target or direction) without recreating it.",
    mutating: true,
    schema: ItemUpdateSchema,
    examples: [
      { cmd: "item.update", id: "load-1", patch: { value: "750 N" } },
      { cmd: "item.update", id: "support-1", patch: { kind: "pinned" } },
      { cmd: "item.update", id: "load-1", patch: { target: "hole2", direction: "+X" } },
    ],
  },
  "item.remove": {
    summary: "Delete a support, load or refinement by id.",
    mutating: true,
    schema: ItemRemoveSchema,
    examples: [{ cmd: "item.remove", id: "load-2" }],
  },
  "item.suppress": {
    summary:
      "Temporarily exclude (suppressed: true) or re-include (false) a support, load or refinement in the solve while keeping it in the study.",
    mutating: true,
    schema: ItemSuppressSchema,
    examples: [{ cmd: "item.suppress", id: "load-2", suppressed: true }],
  },
  "geometry.query": {
    summary:
      'Find geometry by name, ids or a query (kind, diameter, area, normal, near a point, largest N, or a CadQuery-style string such as ">Z[-2]") and get stable names with area, normal, centroid and diameter; omit target to list all features.',
    mutating: false,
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
      "Run pre-solve checks (missing material, supports or loads, under-constrained or free bodies, unresolved selections, suspicious magnitudes) and return problems with fixes.",
    mutating: false,
    schema: StudyCheckSchema,
    examples: [{ cmd: "study.check" }],
  },
  "study.run": {
    summary:
      "Mesh and solve the study (refuses while study.check reports errors); progress streams as events and the result is read with results.summary.",
    mutating: false,
    schema: StudyRunSchema,
    examples: [{ cmd: "study.run" }],
  },
  "results.summary": {
    summary:
      "Get the verdict, quality checks, peak stress, displacement, safety factor and reactions of the last run as JSON; always includes the quality block.",
    mutating: false,
    schema: ResultsSummarySchema,
    examples: [{ cmd: "results.summary" }],
  },
  "results.probe": {
    summary:
      "Read result values at a point [x, y, z] (interpolated) or over selected faces (min, max, mean).",
    mutating: false,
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
    mutating: false,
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
    mutating: false,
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
      "Write a report with setup (and who created each item), results, quality checks and verdict to a file.",
    mutating: false,
    schema: ReportExportSchema,
    examples: [{ cmd: "report.export", path: "bracket-report.html", format: "html" }],
  },
  "study.save": {
    summary: "Save the study to a diffable *.loadpath.json file.",
    mutating: false,
    schema: StudySaveSchema,
    examples: [{ cmd: "study.save", path: "bracket.loadpath.json" }, { cmd: "study.save" }],
  },
  "study.open": {
    summary:
      "Open a *.loadpath.json study, reload its geometry and re-match its selections, reporting anything that moved or was lost.",
    mutating: false,
    schema: StudyOpenSchema,
    examples: [{ cmd: "study.open", path: "bracket.loadpath.json" }],
  },
  "history.undo": {
    summary:
      'Undo the last study change, the last N ("steps"), or every change back to and including a history entry ("to": "h-4"), as one step.',
    mutating: false,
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
    mutating: false,
    schema: HistoryRedoSchema,
    examples: [{ cmd: "history.redo" }, { cmd: "history.redo", steps: 2 }],
  },
  "agents.pause": {
    summary:
      "Pause (true) or resume (false) every agent on this session: while paused, agent commands fail with AgentsPaused and people keep working. Only a person can send it.",
    mutating: false,
    schema: AgentsPauseSchema,
    examples: [
      { cmd: "agents.pause", paused: true },
      { cmd: "agents.pause", paused: false },
    ],
  },
  "study.cancel": {
    summary:
      "Cancel the running study.run or study.sweep: the mesher and solver stop, and the study and its last results stay as they were. Allowed while a run is in progress; fails with NothingToCancel when none is.",
    mutating: false,
    schema: StudyCancelSchema,
    examples: [{ cmd: "study.cancel" }],
  },
}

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
  const source = SOURCES[name]
  return {
    name,
    summary: source.summary,
    mutating: source.mutating,
    jsonSchema: toJsonSchema(source.schema),
    examples: source.examples,
  }
})

export const MUTATING_COMMAND_NAMES: readonly CommandName[] = COMMAND_NAMES.filter(
  (n) => SOURCES[n].mutating,
)

export const isMutating = (command: Command): command is MutatingCommand =>
  SOURCES[command.cmd].mutating

const isCommandName = (s: string): s is CommandName => s in SOURCES

/** True for the name of a command that changes the study (what study_apply accepts). */
export const isMutatingCommandName = (s: unknown): s is MutatingCommandName =>
  typeof s === "string" && isCommandName(s) && SOURCES[s].mutating

const NOT_AN_OBJECT_FIX = `Send a JSON object with a "cmd" field, e.g. ${JSON.stringify(SOURCES["load.add"].examples[0])}. Commands: ${COMMAND_NAMES.join(", ")}.`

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
  if (!isCommandName(cmd)) {
    const suggestions = closestMatches(cmd, COMMAND_NAMES)
    return Result.fail(
      loadpathError(
        "UnknownCommand",
        `"${cmd}" is not a Loadpath command${suggestions.length > 0 ? `; did you mean ${quoteList(suggestions)}?` : "."}`,
        `Use one of: ${COMMAND_NAMES.join(", ")}.`,
        { path: ["cmd"], suggestions },
      ),
    )
  }
  const source = SOURCES[cmd]
  const schema = source.pick === undefined ? Result.succeed(source.schema) : source.pick(input)
  return Result.flatMap(schema, (s: Variant<CommandName>) =>
    decodeOrError(s, input, {
      what: `${cmd} command`,
      code: "InvalidCommand",
      example: source.examples[0],
    }),
  )
}
