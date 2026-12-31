import { Result, Schema, Struct } from "effect"
import {
  AgentsPauseSchema,
  StandardsUseSchema,
  StudyCancelSchema,
  StudyFollowSchema,
  StudyApplySchema,
  type Command,
  type CommandJson,
  type CommandName,
  GeometryHealSchema,
  GeometryImportSchema,
  GeometryQuerySchema,
  HistoryRedoSchema,
  HistoryUndoSchema,
  ItemRemoveSchema,
  ItemSuppressSchema,
  ItemUpdateSchema,
  MaterialAssignSchema,
  MaterialCustomSchema,
  MaterialLibrarySchema,
  MeshGenerateSchema,
  MeshRefineSchema,
  MeshSetSchema,
  type MutatingCommand,
  type MutatingCommandName,
  type SessionCommandName,
  ReportExportSchema,
  ResultsProbeSchema,
  ResultsCompareSchema,
  ResultsExportSchema,
  ResultsListSchema,
  ResultsRenderSchema,
  ResultsSummarySchema,
  SelectionConfirmSchema,
  SelectionNameSchema,
  SelectionRemoveSchema,
  StudyCheckSchema,
  StudyNewSchema,
  StudyOpenSchema,
  StudyCopySchema,
  StudySampleSchema,
  StudyRunSchema,
  StudySaveSchema,
  StudySetSchema,
  StudyGoalSchema,
  StudySweepSchema,
  StudyConvergeSchema,
  SupportAddSchema,
  LoadAddSchema,
  LOAD_KIND,
  LOAD_KINDS,
  SUPPORT_KIND,
  SUPPORT_KINDS,
  CONTACT_KIND,
  CONTACT_KINDS,
  ContactSetSchema,
  CONNECTOR_KIND,
  CONNECTOR_KINDS,
  ConnectorAddSchema,
  THERMAL_KIND,
  THERMAL_KINDS,
  ThermalAddSchema,
  SHELL_KIND,
  ShellSetSchema,
  BEAM_KIND,
  BeamSetSchema,
  IDEALISE_KIND,
  BodyIdealiseSchema,
  ViewFocusSchema,
  ViewSetSchema,
  SelectionSetSchema,
  MarkupAddSchema,
  MarkupListSchema,
  MaterialSearchSchema,
  MarkupReplySchema,
  MarkupResolveSchema,
  MarkupRejectSchema,
  MarkupReopenSchema,
  ProposalAcceptSchema,
  ProposalRejectSchema,
  DiagnosticsReportSchema,
  TabCloseSchema,
  TabListSchema,
  TabMoveSchema,
  ProjectListSchema,
  ProjectOpenSchema,
  ProjectCreateSchema,
  ProjectRenameSchema,
  ProjectDuplicateSchema,
  ProjectDeleteSchema,
  AppUpdateSchema,
  TabOpenSchema,
  TabReopenSchema,
  TabSwitchSchema,
  CONNECTOR_KIND_LINES,
  CONTACT_KIND_LINES,
  LOAD_KIND_LINES,
  SUPPORT_KIND_LINES,
  THERMAL_KIND_LINES,
} from "./commands"
import { MAX_INPUT_TEXT, decodeOrError, inputShapeError } from "./decode"
import { type LoadpathError, type LoadpathErrorOf, loadpathError } from "./errors"
import { type KindLine, type KindTable, availableKinds } from "./kinds"
import { isRecord } from "./schema-util"
import { closestMatches, quoteInput, quoteList } from "./text"

/** A schema that decodes `K` commands: read-only in its type, so a narrower variant is one too. */
type Variant<K extends CommandName> = Schema.Top &
  Schema.ConstraintDecoder<Extract<Command, { readonly cmd: K }>>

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
 * - "control": steers the session, not the study (agents.pause, study.cancel);
 * - "review": writes the review notes beside the study, never the study (markup.add, ...).
 */
export const ACCESSES = ["setup", "replace", "look", "job", "file", "control", "review"] as const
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

type KindCommand = "support.add" | "load.add" | "contact.set" | "connector.add" | "thermal.add"

/** Each kind of each family command, whether this build applies it, and when to use it. */
export const COMMAND_KINDS: { readonly [C in KindCommand]: readonly KindLine[] } = {
  "support.add": SUPPORT_KIND_LINES,
  "load.add": LOAD_KIND_LINES,
  "contact.set": CONTACT_KIND_LINES,
  "connector.add": CONNECTOR_KIND_LINES,
  "thermal.add": THERMAL_KIND_LINES,
}

/** The kind lines of a command, or none when it has no kinds. */
export const kindLinesOf = (name: CommandName): readonly KindLine[] => {
  const lines: { readonly [C in CommandName]?: readonly KindLine[] } = COMMAND_KINDS
  return lines[name] ?? []
}

/**
 * Decode a family command with its own kind's schema, so an error names the right fields; an
 * unknown kind is refused with the closest kind and an example.
 */
const kindPick =
  <C extends KindCommand, K extends string>(
    cmd: C,
    noun: string,
    kinds: readonly [K, ...K[]],
    table: KindTable<K> & { readonly [P in K]: { readonly schema: Variant<C> } },
  ) =>
  (input: Readonly<Record<string, unknown>>): Result.Result<Variant<C>, LoadpathError> => {
    const kind = input["kind"]
    const known = kinds.find((k) => k === kind)
    if (known !== undefined) return Result.succeed(table[known].schema)
    const suggestion = typeof kind === "string" ? closestMatches(kind, kinds, 1)[0] : undefined
    const example = JSON.stringify(table[kinds[0]].examples[0])
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        kind === undefined
          ? `Invalid ${cmd} command: field "kind" is required.`
          : `Invalid ${cmd} command: field "kind" is ${quoteInput(kind)}, which is not a ${noun} kind${suggestion === undefined ? "" : `; did you mean "${suggestion}"?`}`,
        `Set "kind" to one of ${quoteList(kinds)}. Example of a valid ${cmd} command: ${example}`,
        { path: ["kind"] },
      ),
    )
  }

/** The examples of a family's available kinds, in list order. */
const availableExamples = <K extends string>(
  kinds: readonly [K, ...K[]],
  table: KindTable<K> & {
    readonly [P in K]: { readonly examples: readonly [CommandJson, ...CommandJson[]] }
  },
): readonly [CommandJson, ...CommandJson[]] => {
  const examples = availableKinds(kinds, table).flatMap((k) => table[k].examples)
  const [first, ...rest] = examples
  // A family with no kind in this build shows its first kind's example, so decode errors have one.
  return first === undefined ? [table[kinds[0]].examples[0]] : [first, ...rest]
}

/** The first load.add example, also shown in decode errors. */
const LOAD_EXAMPLE: CommandJson = LOAD_KIND.force.examples[0]

const NOT_YET = "Not in this build yet; commands_describe lists its kinds."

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
  "selection.confirm": {
    summary:
      "After a re-import, settle a target that needs confirmation or was lost: accept the best guess, or put it on a selector's faces. study.run refuses until every target is settled.",
    doing: "confirming a target",
    access: "setup",
    schema: SelectionConfirmSchema,
    examples: [
      { cmd: "selection.confirm", target: { item: "load-2" }, faces: "best" },
      {
        cmd: "selection.confirm",
        target: { item: "load-2" },
        faces: { query: { kind: "hole", near: [30, 2.5, 20], count: 1 } },
      },
      {
        cmd: "selection.confirm",
        target: { selection: "holes.mount" },
        faces: ["f9", "f10", "f11"],
      },
    ],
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
    pick: kindPick("support.add", "support", SUPPORT_KINDS, SUPPORT_KIND),
    examples: availableExamples(SUPPORT_KINDS, SUPPORT_KIND),
  },
  "load.add": {
    summary:
      'Apply a load: "force" on faces, "pressure" normal to faces, "gravity" on the whole part, "bearing" on a hole, or "remote" force acting at a point; values need units ("500 N", "2 MPa", "5 kg"). Returns the new item id.',
    doing: "adding a load",
    access: "setup",
    schema: LoadAddSchema,
    pick: kindPick("load.add", "load", LOAD_KINDS, LOAD_KIND),
    examples: availableExamples(LOAD_KINDS, LOAD_KIND),
  },
  "mesh.set": {
    summary:
      'Set the global mesh size: "auto" (recommended default), "coarse", "fine", or an element size like "2 mm".',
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
      "Set the study name, analysis type (static, modal for natural frequencies, or buckling) and that type's pass/fail criteria: static's targetSafetyFactor and maxDisplacement, modal's minFrequency and avoid, buckling's minLoadFactor.",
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
      { cmd: "study.set", analysis: { type: "modal", modes: 6 }, minFrequency: "100 Hz" },
    ],
  },
  "study.goal": {
    summary:
      "Set the design goal: minimise mass, peakStress or displacement (optionally at a point), or maximise safetyFactor, frequency or loadFactor, as the study's type produces them; the study's criteria are its constraints. Each run of a new part version becomes a candidate; the best is the best trusted one that meets every criterion. null clears it.",
    doing: "setting the design goal",
    access: "setup",
    schema: StudyGoalSchema,
    examples: [
      { cmd: "study.goal", goal: { minimise: "mass" } },
      { cmd: "study.goal", goal: { minimise: "displacement", at: [80, 10, 5] } },
      { cmd: "study.goal", goal: null },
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
  "contact.set": {
    summary: `Say how two bodies or faces meet: bonded, free, contact or shrinkFit. ${NOT_YET}`,
    doing: "setting a connection",
    access: "setup",
    schema: ContactSetSchema,
    pick: kindPick("contact.set", "connection", CONTACT_KINDS, CONTACT_KIND),
    examples: availableExamples(CONTACT_KINDS, CONTACT_KIND),
  },
  "connector.add": {
    summary: `Join faces with a spring, rigid link, bolt or pin. ${NOT_YET}`,
    doing: "adding a connector",
    access: "setup",
    schema: ConnectorAddSchema,
    pick: kindPick("connector.add", "connector", CONNECTOR_KINDS, CONNECTOR_KIND),
    examples: availableExamples(CONNECTOR_KINDS, CONNECTOR_KIND),
  },
  "thermal.add": {
    summary: `Say how heat enters and leaves faces: temperature, convection, heatFlux, heatPower or radiation. ${NOT_YET}`,
    doing: "adding a heat boundary",
    access: "setup",
    schema: ThermalAddSchema,
    pick: kindPick("thermal.add", "heat boundary", THERMAL_KINDS, THERMAL_KIND),
    examples: availableExamples(THERMAL_KINDS, THERMAL_KIND),
  },
  "shell.set": {
    summary:
      `Give thin-walled faces a shell thickness. ${SHELL_KIND.available ? "" : "Not in this build yet."}`.trim(),
    doing: "setting a shell thickness",
    access: "setup",
    schema: ShellSetSchema,
    examples: SHELL_KIND.examples,
  },
  "beam.set": {
    summary:
      `Give straight members a beam or truss section. ${BEAM_KIND.available ? "" : "Not in this build yet."}`.trim(),
    doing: "setting a beam section",
    access: "setup",
    schema: BeamSetSchema,
    examples: BEAM_KIND.examples,
  },
  "body.idealise": {
    summary:
      `Model the part as a solid, shells or beams. ${IDEALISE_KIND.available ? "" : "Not in this build yet."}`.trim(),
    doing: "idealising the part",
    access: "setup",
    schema: BodyIdealiseSchema,
    examples: IDEALISE_KIND.examples,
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
    // Only a real command's name is repeated as the step's name; anything else is "?".
    const named = isRecord(step) ? step["cmd"] : undefined
    const cmd = isCommandName(named) ? named : "?"
    if (Result.isFailure(decoded)) return Result.fail(stepError(decoded.failure, index, cmd))
    if (!isSetupCommandName(decoded.success.cmd)) {
      return Result.fail(
        stepError(
          loadpathError(
            "InvalidCommand",
            `Only setup commands can be applied together. ${cmd} is not one. Nothing was applied.`,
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
  "material.search": {
    summary:
      "Find library materials (cited values) by name, family, or ranges of yield, ultimate, E and density; every criterion must hold. Gives each match's id for material.assign and its values; with no criteria, the whole library.",
    doing: "searching the material library",
    access: "look",
    schema: MaterialSearchSchema,
    examples: [
      { cmd: "material.search", query: "6061" },
      { cmd: "material.search", family: "Stainless steel", yield: ">= 500 MPa" },
      { cmd: "material.search", yield: "> 250 MPa", density: "< 3 g/cm^3" },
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
      "Mesh and solve the study (refuses while study.check reports errors); progress streams as events and the result is read with results.summary. With reimport: true, read the part's file again first (after a CAD re-export); the answer says how the verdict changed.",
    doing: "running the study",
    access: "job",
    schema: StudyRunSchema,
    examples: [{ cmd: "study.run" }, { cmd: "study.run", reimport: true }],
  },
  "mesh.generate": {
    summary:
      "Mesh the study as set up without solving, to judge the mesh first: element count, size and quality (share of poor elements, and whether any touch a fixture or load). study.run reuses this mesh. Needs only a part.",
    doing: "meshing the part",
    access: "job",
    schema: MeshGenerateSchema,
    examples: [{ cmd: "mesh.generate" }],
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
      "Read result values, the error estimate among them, at a point [x, y, z] (interpolated) or over selected faces (min, max, mean).",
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
      "Render a PNG of a result contour (vonMises, averaged or element; displacement; safetyFactor; error, where the mesh is too coarse), the mesh, or the setup, from a chosen view; for agents that can see images.",
    doing: "drawing the results",
    access: "look",
    schema: ResultsRenderSchema,
    examples: [
      { cmd: "results.render", field: "vonMises", view: "iso" },
      { cmd: "results.render", field: "setup", view: "iso", width: 1000, height: 650 },
      { cmd: "results.render", field: "displacement", view: "-Y", deformed: 200 },
      { cmd: "results.render", field: "safetyFactor" },
      { cmd: "results.render", field: "vonMises", stress: "element" },
      { cmd: "results.render", field: "error" },
      { cmd: "results.render", field: "vonMises", view: "+Z", clip: { normal: "+Z", at: 10 } },
      { cmd: "results.render", field: "vonMises", clip: { through: "weakest", normal: "+Y" } },
      { cmd: "results.render", field: "safetyFactor", compare: "side-by-side" },
    ],
  },
  "results.list": {
    summary:
      "List result values as a table with units in the header, in JSON or CSV: at evenly spaced points along a straight path through the part (interpolated), or at every node of some faces. Each row says whether its stress is trusted.",
    doing: "listing results",
    access: "look",
    schema: ResultsListSchema,
    examples: [
      {
        cmd: "results.list",
        path: { from: [35.36, 35.36, 10], to: [70.71, 70.71, 10], points: 11 },
        fields: ["vonMises", "principalMax"],
      },
      { cmd: "results.list", target: "hole1", fields: ["vonMises", "safetyFactor"], format: "csv" },
      { cmd: "results.list", section: { through: "weakest", normal: "+Z" }, format: "csv" },
    ],
  },
  "results.compare": {
    summary:
      "Compare the last run with the run before it, which the session keeps: each run's verdict, safety factor, peak stress and displacement, what changed in one sentence, and whether a difference plot can be drawn (the same mesh). Draw them with results.render compare.",
    doing: "comparing two runs",
    access: "look",
    schema: ResultsCompareSchema,
    examples: [{ cmd: "results.compare" }],
  },
  "results.export": {
    summary:
      'Write the last run\'s results for people without Loadpath: "viewer", one HTML file with the mesh, fields, legend and verdict that opens and orbits in any browser offline; "vtu" for ParaView; "gif", the deformation looping.',
    doing: "exporting the results",
    access: "file",
    schema: ResultsExportSchema,
    examples: [
      { cmd: "results.export", format: "viewer" },
      { cmd: "results.export", format: "vtu", path: "bracket.vtu" },
      { cmd: "results.export", format: "gif", field: "displacement" },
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
  "study.converge": {
    summary:
      'Check the up-to-date static results for mesh independence: solve two coarser meshes from the same size field (finer ones with finer: true; only a ball around the weakest spot with region: "peak") and report each verdict number\'s observed order and error band (three-mesh GCI), or why none can be given.',
    doing: "checking mesh independence",
    access: "job",
    schema: StudyConvergeSchema,
    examples: [
      { cmd: "study.converge" },
      { cmd: "study.converge", finer: true },
      { cmd: "study.converge", region: "peak", finer: true },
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
  // "replace": it writes the copy and then swaps the open study for it, as study.open does, so it
  // waits for a running job (Busy) and starts a fresh undo history.
  "study.copy": {
    summary:
      "Copy the study's setup into a new study file and open it, optionally as another analysis type: keeps what that type accepts and says what it dropped.",
    doing: "copying the study",
    access: "replace",
    schema: StudyCopySchema,
    examples: [
      { cmd: "study.copy", path: "bracket-frequency.loadpath.json", analysis: { type: "modal" } },
      { cmd: "study.copy", path: "bracket-v2.loadpath.json", name: "Bracket, thicker base" },
    ],
  },
  // "replace": it copies the sample into the study folder, then imports its part or opens its study.
  "study.sample": {
    summary:
      "Open a sample Loadpath ships, copied into the study folder: its part, or its ready-to-run study when it has one.",
    doing: "opening a sample",
    access: "replace",
    schema: StudySampleSchema,
    examples: [{ cmd: "study.sample", name: "l-bracket" }],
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
  "standards.use": {
    summary:
      "Choose the company standards file (loadpath.standards.json) every study follows, or null to find it by walking up from the study's folder. Only a person can send it.",
    doing: "choosing the company standards",
    access: "control",
    schema: StandardsUseSchema,
    examples: [
      { cmd: "standards.use", path: "/Users/maya/acme/loadpath.standards.json" },
      { cmd: "standards.use", path: null },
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
  "study.follow": {
    summary:
      "When the part's file changes on disk (a CAD re-export), re-import it and run again on its own (autoRerun: true), or only offer to (false). Kept beside the study, not in its history.",
    doing: "following the part's file",
    access: "control",
    schema: StudyFollowSchema,
    examples: [
      { cmd: "study.follow", autoRerun: true },
      { cmd: "study.follow", autoRerun: false },
    ],
  },
  "study.apply": {
    summary:
      "Apply setup commands as one change, all or nothing: one undo step takes them all back, and if any fails nothing changes and the error names commands[i]. dryRun answers without changing the study; propose shows the change on the model for the person to accept or reject, and changes nothing until they accept.",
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
      {
        cmd: "study.apply",
        commands: [
          { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
          { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
        ],
        propose: true,
      },
    ],
  },
  "proposal.accept": {
    summary:
      "Accept the waiting proposal: its commands are applied exactly as shown, as one change credited to the agent that proposed it and approved by you. Refused with ProposalStale once the setup has changed since it was proposed. Only a person can send it.",
    doing: "accepting a proposal",
    access: "setup",
    schema: ProposalAcceptSchema,
    examples: [{ cmd: "proposal.accept", id: "p-1" }],
  },
  "proposal.reject": {
    summary:
      "Reject the waiting proposal, optionally saying why; the reason reaches the agent that proposed it and nothing changes. Only a person can send it.",
    doing: "rejecting a proposal",
    access: "control",
    schema: ProposalRejectSchema,
    examples: [
      { cmd: "proposal.reject", id: "p-1" },
      {
        cmd: "proposal.reject",
        id: "p-1",
        reason: "The bracket is welded at the base, not bolted.",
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
      "Set how the user's Loadpath app draws the results, as its menus do: the plot (vonMises, displacement, safetyFactor, error, or null) and averaged or element stress, the deformed shape and its animation, the mesh, colour map, bands, feature edges, probe markers ([] clears them), the verdict's checks list, a section view (clip) and comparing with the previous run (compare). Answers even when no app is open. Changes nothing in the study.",
    doing: "changing the view",
    access: "control",
    schema: ViewSetSchema,
    examples: [
      { cmd: "view.set", plot: "safetyFactor" },
      { cmd: "view.set", plot: "vonMises", stress: "element" },
      { cmd: "view.set", deformed: true, animate: true },
      { cmd: "view.set", plot: null },
      { cmd: "view.set", meshView: true, colormap: "turbo", banded: true },
      { cmd: "view.set", probes: [], verdictDetails: true },
      { cmd: "view.set", clip: { normal: "+Z", at: 10 } },
      { cmd: "view.set", clip: { through: "weakest", normal: "+Y" } },
      { cmd: "view.set", clip: null },
      { cmd: "view.set", compare: "side-by-side" },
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
  "markup.add": {
    summary:
      'Add a review note on the part or the results: on a selector ("hole1"), an item id, "weakest" or "max" (a spot of the last run) or a point [x, y, z]. Notes are kept beside the study, never in it or its undo history; a note follows its faces when the part is re-imported.',
    doing: "adding a review note",
    access: "review",
    schema: MarkupAddSchema,
    examples: [
      { cmd: "markup.add", text: "Is this hole big enough for an M8 bolt?", on: "hole1" },
      { cmd: "markup.add", text: "Check this against the hand calculation.", on: "weakest" },
      { cmd: "markup.add", text: "Who chose 500 N?", on: "load-1" },
      { cmd: "markup.add", text: "Burr here on the prototype.", on: [10, 0, 5] },
    ],
  },
  "markup.list": {
    summary:
      "List the review notes, open first: each with its replies and where it is now: anchored, moved (its faces matched elsewhere on a changed part), waiting (a guess to check), gone, or stale (a note on results a later change or run replaced), with what it was on in words.",
    doing: "reading the review notes",
    access: "look",
    schema: MarkupListSchema,
    examples: [{ cmd: "markup.list" }],
  },
  "markup.reply": {
    summary: "Reply to a review note; the reply is kept with it.",
    doing: "replying to a review note",
    access: "review",
    schema: MarkupReplySchema,
    examples: [{ cmd: "markup.reply", id: "note-1", text: "Yes: 8.5 mm clearance." }],
  },
  "markup.resolve": {
    summary: "Mark a review note resolved: what it asked for is done.",
    doing: "resolving a review note",
    access: "review",
    schema: MarkupResolveSchema,
    examples: [{ cmd: "markup.resolve", id: "note-1" }],
  },
  "markup.reject": {
    summary: "Reject a review note, saying why (a reason is required).",
    doing: "rejecting a review note",
    access: "review",
    schema: MarkupRejectSchema,
    examples: [
      { cmd: "markup.reject", id: "note-2", reason: "The load comes from the customer's spec." },
    ],
  },
  "markup.reopen": {
    summary: "Reopen a resolved or rejected review note.",
    doing: "reopening a review note",
    access: "review",
    schema: MarkupReopenSchema,
    examples: [{ cmd: "markup.reopen", id: "note-1" }],
  },
  "diagnostics.report": {
    summary:
      'Draft a GitHub issue for the person to file: the toolchain, the last failing command and its error, and the mesher and solver log tails, with home paths, the user name and token contents removed. Answers a link to open (or a file when the draft is too long for one); it files and sends nothing. The STEP file only with include ["step"], when the person agrees.',
    doing: "drafting an issue report",
    access: "file",
    schema: DiagnosticsReportSchema,
    examples: [
      { cmd: "diagnostics.report", what: "Meshing fails on the bracket after a fillet change" },
      { cmd: "diagnostics.report", what: "The solver crashes on this part", include: ["step"] },
    ],
  },
  "tab.list": {
    summary:
      "List the open study tabs in order: which one the app shows, which have unsaved changes, and which are running.",
    doing: "looking at the tabs",
    access: "control",
    schema: TabListSchema,
    examples: [{ cmd: "tab.list" }],
  },
  "tab.open": {
    summary:
      "Open a new study tab and show it: empty, or with a study file or STEP part. A study already open in a tab is shown instead. Your later commands go to it.",
    doing: "opening a tab",
    access: "control",
    schema: TabOpenSchema,
    examples: [{ cmd: "tab.open" }, { cmd: "tab.open", path: "bracket.loadpath.json" }],
  },
  "tab.switch": {
    summary: "Show another study tab. Your later commands go to it.",
    doing: "switching tabs",
    access: "control",
    schema: TabSwitchSchema,
    examples: [{ cmd: "tab.switch", tab: "tab-2" }],
  },
  "tab.close": {
    summary:
      "Close a study tab. Refused with TabUnsaved when it has unsaved changes and Busy while it runs, unless discard is true; tab.reopen brings it back.",
    doing: "closing a tab",
    access: "control",
    schema: TabCloseSchema,
    examples: [
      { cmd: "tab.close", tab: "tab-2" },
      { cmd: "tab.close", tab: "tab-2", discard: true },
    ],
  },
  "tab.reopen": {
    summary:
      "Reopen the last closed tab where it was, with its study as it was closed, unsaved changes included.",
    doing: "reopening a tab",
    access: "control",
    schema: TabReopenSchema,
    examples: [{ cmd: "tab.reopen" }],
  },
  "tab.move": {
    summary: "Move a study tab to another place in the row.",
    doing: "moving a tab",
    access: "control",
    schema: TabMoveSchema,
    examples: [{ cmd: "tab.move", tab: "tab-2", to: 0 }],
  },
  "project.list": {
    summary:
      "List the saved projects, newest first: each one's name, file, when it changed and its last verdict in words, read from its kept results without solving.",
    doing: "looking at the projects",
    access: "control",
    schema: ProjectListSchema,
    examples: [{ cmd: "project.list" }, { cmd: "project.list", query: "bracket" }],
  },
  "project.open": {
    summary:
      "Open a project in a tab and show it (a project already open is shown). A study from outside the projects folder stays where it is and joins the list. Your later commands go to it.",
    doing: "opening a project",
    access: "control",
    schema: ProjectOpenSchema,
    examples: [
      { cmd: "project.open", path: "/Users/maya/Documents/Loadpath/Bracket.loadpath.json" },
    ],
  },
  "project.create": {
    summary:
      "Start a project from a STEP part or a sample in a new tab. It is saved in the projects folder at once and after every change; no save is needed.",
    doing: "starting a project",
    access: "control",
    schema: ProjectCreateSchema,
    examples: [
      { cmd: "project.create", step: "/Users/maya/Downloads/bracket.step" },
      { cmd: "project.create", sample: "l-bracket", name: "L-bracket trial" },
    ],
  },
  "project.rename": {
    summary:
      "Rename a project: its study file and the results and notes beside it move together, history kept. Works while it is open.",
    doing: "renaming a project",
    access: "control",
    schema: ProjectRenameSchema,
    examples: [{ cmd: "project.rename", path: "Bracket.loadpath.json", name: "Bracket v2" }],
  },
  "project.duplicate": {
    summary: "Copy a project, with its kept results, beside it under a new name.",
    doing: "copying a project",
    access: "control",
    schema: ProjectDuplicateSchema,
    examples: [{ cmd: "project.duplicate", path: "Bracket.loadpath.json" }],
  },
  "project.delete": {
    summary:
      "Move a project's files to the Trash (never deleted outright); an open project's tab closes first. Only a person can send it.",
    doing: "moving a project to the trash",
    access: "control",
    schema: ProjectDeleteSchema,
    examples: [{ cmd: "project.delete", path: "Bracket.loadpath.json" }],
  },
  "app.update": {
    summary:
      "The app's own update: the version running and whether a newer one is downloading or ready. With restart, ask the user to restart to install it; they choose when, and it never closes unsaved or running tabs unasked.",
    doing: "looking at the app's update",
    access: "control",
    schema: AppUpdateSchema,
    examples: [{ cmd: "app.update" }, { cmd: "app.update", restart: true }],
  },
} satisfies { readonly [K in SessionCommandName]: SpecSource<K, Access> }

/** Every command's source, read as one table (its literal types live in the two tables above). */
const SOURCES: Readonly<Record<CommandName, SpecSource<CommandName, Access>>> = {
  ...SETUP_SOURCES,
  ...SESSION_SOURCES,
}

const COMMAND_NAMES: readonly CommandName[] = Struct.keys(SOURCES)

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

/**
 * Commands only a person may send, from the Loadpath window. The session and the workspace refuse
 * any other author before one runs (session-core `person-only.ts`), and
 * apps/cli/test/person-only-routes.test.ts tries each one through every other route.
 */
export const HUMAN_ONLY_COMMANDS = [
  "agents.pause",
  "standards.use",
  "proposal.accept",
  "proposal.reject",
  "project.delete",
] as const satisfies readonly SessionCommandName[]
export type HumanOnlyCommandName = (typeof HUMAN_ONLY_COMMANDS)[number]

export const isHumanOnly = (name: CommandName): name is HumanOnlyCommandName =>
  (HUMAN_ONLY_COMMANDS as readonly CommandName[]).includes(name)

/** Whether `s` names a command (an own key of the table: "constructor" or "__proto__" never does). */
export const isCommandName = (s: unknown): s is CommandName =>
  typeof s === "string" && Object.hasOwn(SOURCES, s)

/** The schema command `name` is decoded with (every variant of a family), or null if none is. */
export const commandSchema = (name: string): Schema.Top | null =>
  isCommandName(name) ? SOURCES[name].schema : null

/** The commands recorded in history: the keys of the setup table, so the union and it agree. */
export const MUTATING_COMMAND_NAMES: readonly MutatingCommandName[] = Struct.keys(SETUP_SOURCES)

/** The commands study.apply folds: every mutating command but geometry.import, which reads a file. */
export const SETUP_COMMAND_NAMES = MUTATING_COMMAND_NAMES.filter((n) => n !== "geometry.import")

const isSetupCommandName = (s: string): boolean => s !== "geometry.import" && s in SETUP_SOURCES

/** True for the name of a command that changes the study (what study_apply accepts). */
export const isMutatingCommandName = (s: unknown): s is MutatingCommandName =>
  typeof s === "string" && Object.hasOwn(SETUP_SOURCES, s)

export const isMutating = (command: Command): command is MutatingCommand =>
  isMutatingCommandName(command.cmd)

/** Commands that only look at the study; each answer is announced as a command.read event. */
export type LookCommandName = {
  readonly [K in SessionCommandName]: (typeof SESSION_SOURCES)[K]["access"] extends "look"
    ? K
    : never
}[SessionCommandName]

export const LOOK_COMMANDS: readonly LookCommandName[] = Struct.keys(SESSION_SOURCES).filter(
  (n): n is LookCommandName => SESSION_SOURCES[n].access === "look",
)

/** Which commands still answer while a long job (import, open, run, sweep) runs. */
const DURING_JOB: { readonly [A in Access]: boolean } = {
  look: true,
  file: true,
  control: true,
  review: true,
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
  // A note is a new entry each time, and taken back only by another markup command.
  review: "change",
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
    `${quoteInput(name)} is not a Loadpath command.${suggestions.length > 0 ? ` Did you mean ${quoteList(suggestions)}?` : ""}`,
    `Use one of: ${COMMAND_NAMES.join(", ")}.`,
    { path: ["cmd"], suggestions },
  )
}

const NOT_AN_OBJECT_FIX = `Send a JSON object with a "cmd" field, e.g. ${JSON.stringify(LOAD_EXAMPLE)}. Commands: ${COMMAND_NAMES.join(", ")}.`

/**
 * Decode an untrusted command. Errors name the offending field and include a valid example of
 * that command, so an agent can correct itself in one step.
 */
/**
 * Why a command is refused before it is read at all: nested too deep, or a text longer than any
 * field takes (a 100,000-character name). Null when its shape is fine.
 */
export const commandShapeError = (input: unknown): LoadpathError | null =>
  inputShapeError(input, { what: "command", code: "InvalidCommand", maxText: MAX_INPUT_TEXT })

export const decodeCommand = (input: unknown): Result.Result<Command, LoadpathError> => {
  const shape = commandShapeError(input)
  if (shape !== null) return Result.fail(shape)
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
      example: closestExample(source.examples, input),
    }),
  )
}

/**
 * The example most like what was sent: the same kind first, then the most fields in common, so a
 * refused bearing load shows a bearing load and a refused study.check with expect shows expect.
 */
const closestExample = (
  examples: readonly [CommandJson, ...CommandJson[]],
  input: Readonly<Record<string, unknown>>,
): CommandJson => {
  const score = (example: CommandJson): number => {
    const fields: Readonly<Record<string, unknown>> = example
    const sameKind = "kind" in input && fields["kind"] === input["kind"] ? 100 : 0
    return sameKind + Object.keys(input).filter((k) => k in fields).length
  }
  return examples.reduce((best, e) => (score(e) > score(best) ? e : best), examples[0])
}
