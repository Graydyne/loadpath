import { Effect, Result, Schema, SchemaGetter } from "effect"
import { loadpathError } from "./errors"
import { DirectionSchema, ItemIdSchema, Vec3Schema } from "./geometry"
import { MATERIAL_IDS } from "./materials"
import {
  AccelerationSchema,
  DensitySchema,
  ForceOrMassSchema,
  LengthSchema,
  PressureSchema,
  StressSchema,
} from "./quantities"
import { hasKey, issueFromError, stringCodec } from "./schema-util"
import { AnyQuerySchema, SelectorSchema } from "./selector"
import { type Quantity, parseQuantity } from "./units"

const OptionalName = Schema.optionalKey(
  Schema.NonEmptyString.annotate({
    description: 'Display name shown in the study tree and report, e.g. "Bolt holes".',
  }),
)

const target = (description: string) => SelectorSchema.annotate({ description })

// ---------------------------------------------------------------------------------------------
// Mutating commands (recorded in history, undoable)

export const GeometryImportSchema = Schema.Struct({
  cmd: Schema.Literal("geometry.import"),
  path: Schema.NonEmptyString.annotate({
    description: "Path to a STEP file (.step/.stp), relative to the study folder or absolute.",
  }),
})

const SetName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z][A-Za-z0-9_.-]*$/, {
    message:
      'Set names start with a letter and use letters, digits, ".", "_" or "-", e.g. "holes.mount".',
  }),
)

export const SelectionNameSchema = Schema.Struct({
  cmd: Schema.Literal("selection.name"),
  name: SetName.annotate({
    description: 'Name for the set, e.g. "holes.mount". Re-using a name replaces the set.',
  }),
  target: target("The geometry to name. Each matched hole, boss or face becomes one member."),
})

export const SelectionRemoveSchema = Schema.Struct({
  cmd: Schema.Literal("selection.remove"),
  name: SetName.annotate({
    description:
      'The named set to delete, e.g. "holes.mount". Refused while a support, load or refinement targets it.',
  }),
})

/**
 * Start over on the same part: clears named sets, material, supports, loads, refinements, mesh
 * settings, criteria and the study name. Geometry and history stay (history is the audit trail),
 * and it is one undoable change like any other.
 */
export const StudyNewSchema = Schema.Struct({ cmd: Schema.Literal("study.new") })

export const MaterialLibrarySchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  material: Schema.Literals(MATERIAL_IDS).annotate({
    description: `A library material id: ${MATERIAL_IDS.join(", ")}.`,
  }),
})

export const CustomMaterialSchema = Schema.Struct({
  name: Schema.NonEmptyString.annotate({ description: 'Material name, e.g. "Delrin".' }),
  E: StressSchema.annotate({ description: 'Young\'s modulus, e.g. "69 GPa".' }),
  nu: Schema.Finite.check(
    Schema.isBetween({ minimum: 0, maximum: 0.5, exclusiveMaximum: true }),
  ).annotate({
    description: "Poisson's ratio, 0 ≤ nu < 0.5 (unitless), e.g. 0.33.",
  }),
  density: DensitySchema.annotate({ description: 'Density, e.g. "2.7 g/cm^3".' }),
  yield: Schema.optionalKey(
    StressSchema.annotate({
      description: 'Tensile yield strength, e.g. "276 MPa". Needed for a safety factor.',
    }),
  ),
  printed: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "True for 3D-printed parts: the verdict then warns that layers are weaker.",
    }),
  ),
})
export type CustomMaterial = typeof CustomMaterialSchema.Type

export const MaterialCustomSchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  custom: CustomMaterialSchema,
})

export const MaterialAssignSchema = Schema.Union([MaterialLibrarySchema, MaterialCustomSchema])

export const SUPPORT_KINDS = ["fixed", "sliding", "pinned"] as const
export type SupportKind = (typeof SUPPORT_KINDS)[number]

export const SupportAddSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literals(SUPPORT_KINDS).annotate({
    description:
      '"fixed": no movement at all. "sliding": no movement normal to the face, free in-plane (symmetry planes, resting contact). "pinned": on a hole, free to rotate about its axis only (pins, bolts with clearance).',
  }),
  target: target("The faces to hold."),
  name: OptionalName,
})

export const ForceLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("force"),
  target: target("Faces that share the force (spread by area)."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  name: OptionalName,
})

export const PressureLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("pressure"),
  target: target("Faces under pressure."),
  value: PressureSchema,
  name: OptionalName,
})

export const GravityLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("gravity"),
  value: AccelerationSchema,
  direction: DirectionSchema,
  name: OptionalName,
})

export const BearingLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("bearing"),
  target: target("A hole (cylindrical faces) loaded by a pin or bolt."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  name: OptionalName,
})

export const RemoteLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("remote"),
  target: target("Faces the remote force is transferred through."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  point: Vec3Schema.annotate({
    description: "Where the force acts, [x, y, z] in mm; may be off the part (lever arm).",
  }),
  name: OptionalName,
})

export const LOAD_KINDS = ["force", "pressure", "gravity", "bearing", "remote"] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

export const LoadAddSchema = Schema.Union([
  ForceLoadSchema,
  PressureLoadSchema,
  GravityLoadSchema,
  BearingLoadSchema,
  RemoteLoadSchema,
])

export const MESH_PRESETS = ["auto", "coarse", "medium", "fine"] as const
export type MeshPreset = (typeof MESH_PRESETS)[number]

export type MeshSize =
  { readonly preset: MeshPreset } | { readonly preset: null; readonly size: Quantity<"length"> }

const isMeshPreset = (s: string): s is MeshPreset => (MESH_PRESETS as readonly string[]).includes(s)

export const MeshSizeSchema = stringCodec<MeshSize>({
  identifier: "MeshSize",
  description:
    'Global element size: "auto" (recommended: bbox diagonal / 40, refined for small features), "coarse", "medium", "fine", or a length such as "2 mm".',
  examples: ["auto", "2 mm"],
  is: hasKey<MeshSize>("preset"),
  parse: (s) => {
    const trimmed = s.trim()
    if (isMeshPreset(trimmed)) return Result.succeed({ preset: trimmed })
    return Result.mapError(
      Result.map(parseQuantity(trimmed, "length", "positive"), (size) => ({
        preset: null,
        size,
      })),
      (e) =>
        loadpathError(
          e.code,
          `${e.message.replace(/\.$/, "")} (mesh size must be "auto", "coarse", "medium", "fine" or a length).`,
          'Use "auto" unless you need control, or a length like "2 mm".',
        ),
    )
  },
  format: (m) => (m.preset === null ? m.size.text : m.preset),
})

export const MeshSetSchema = Schema.Struct({
  cmd: Schema.Literal("mesh.set"),
  size: MeshSizeSchema,
})

export const MeshRefineSchema = Schema.Struct({
  cmd: Schema.Literal("mesh.refine"),
  target: target("Faces to mesh finer, typically holes, fillets and load or support faces."),
  size: LengthSchema.annotate({ description: 'Local element size, e.g. "0.5 mm".' }),
  name: OptionalName,
})

export const StudySetSchema = Schema.Struct({
  cmd: Schema.Literal("study.set"),
  name: OptionalName,
  targetSafetyFactor: Schema.optionalKey(
    Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1))).annotate({
      description:
        "Pass/fail threshold on minimum safety factor (yield / von Mises), e.g. 2; null clears it.",
    }),
  ),
  maxDisplacement: Schema.optionalKey(
    Schema.NullOr(LengthSchema).annotate({
      description: 'Pass/fail threshold on peak displacement, e.g. "0.5 mm"; null clears it.',
    }),
  ),
}).check(
  Schema.makeFilter(
    (s) =>
      s.name !== undefined ||
      s.targetSafetyFactor !== undefined ||
      s.maxDisplacement !== undefined ||
      'study.set needs at least one of "name", "targetSafetyFactor", "maxDisplacement".',
  ),
)

const ITEM_ID = ItemIdSchema

export const ItemUpdateSchema = Schema.Struct({
  cmd: Schema.Literal("item.update"),
  id: ITEM_ID,
  patch: Schema.Record(Schema.String, Schema.Unknown)
    .check(
      Schema.makeFilter(
        (p) => Object.keys(p).length > 0 || "patch is empty; give the fields to change.",
      ),
      Schema.makeFilter(
        (p) =>
          !("cmd" in p || "id" in p) ||
          'patch cannot change "cmd" or "id"; remove the item and add a new one instead.',
      ),
    )
    .annotate({
      description:
        'Fields to change, using the same names and formats as the command that created the item, e.g. {"value": "750 N"} or {"target": "hole2"}.',
    }),
})

export const ItemRemoveSchema = Schema.Struct({
  cmd: Schema.Literal("item.remove"),
  id: ITEM_ID,
})

export const ItemSuppressSchema = Schema.Struct({
  cmd: Schema.Literal("item.suppress"),
  id: ITEM_ID,
  suppressed: Schema.Boolean.annotate({
    description:
      "true to leave the item out of the solve (kept in the study), false to restore it.",
  }),
})

// ---------------------------------------------------------------------------------------------
// Read / run commands (no study change, not in history)

const GeometryQueryDecoded = Schema.Struct({
  cmd: Schema.Literal("geometry.query"),
  target: Schema.optionalKey(Schema.toType(SelectorSchema)),
})

/**
 * `{"query": {...}}` at the top level is shorthand for `{"target": {"query": {...}}}`: it is what
 * agents naturally write, and it is unambiguous. Decoding folds it into `target`, so the decoded
 * command has one shape.
 */
export const GeometryQuerySchema = Schema.Struct({
  cmd: Schema.Literal("geometry.query"),
  target: Schema.optionalKey(
    target(
      "What to look up: a name, explicit ids or a query. Omit (and omit query) to list every derived feature (holes, bosses, named planar faces) and named set.",
    ),
  ),
  query: Schema.optionalKey(
    AnyQuerySchema.annotate({
      description:
        'Shorthand for target: {"query": ...}, e.g. {"kind": "hole", "smallest": 2} or the CadQuery-style ">Z[-2]". Use either target or query.',
    }),
  ),
}).pipe(
  Schema.decodeTo(GeometryQueryDecoded, {
    decode: SchemaGetter.transformEffect((input) => {
      if (input.query === undefined) return Effect.succeed(input)
      if (input.target !== undefined) {
        return Effect.fail(
          issueFromError(
            loadpathError(
              "InvalidCommand",
              'give "target" or "query", not both',
              'Drop one, e.g. {"cmd": "geometry.query", "query": {"kind": "hole"}}.',
              { path: ["query"] },
            ),
            input,
          ),
        )
      }
      return Effect.succeed({ cmd: input.cmd, target: { query: input.query } })
    }),
    encode: SchemaGetter.transform((command) => command),
  }),
)

export const StudyCheckSchema = Schema.Struct({ cmd: Schema.Literal("study.check") })
export const StudyRunSchema = Schema.Struct({ cmd: Schema.Literal("study.run") })
export const ResultsSummarySchema = Schema.Struct({ cmd: Schema.Literal("results.summary") })

export const RESULT_FIELDS = ["vonMises", "displacement", "safetyFactor"] as const
export type ResultField = (typeof RESULT_FIELDS)[number]

export const ResultsProbeSchema = Schema.Struct({
  cmd: Schema.Literal("results.probe"),
  at: Schema.Union([Vec3Schema, SelectorSchema]).annotate({
    description:
      "A point [x, y, z] in mm (interpolated value), or a selector (min/max/mean over those faces).",
  }),
})

export const RENDER_FIELDS = ["vonMises", "displacement", "safetyFactor", "mesh", "setup"] as const
export const RENDER_VIEWS = ["iso", "+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const

export const ResultsRenderSchema = Schema.Struct({
  cmd: Schema.Literal("results.render"),
  field: Schema.Literals(RENDER_FIELDS).annotate({
    description:
      '"setup" shows supports and loads; "mesh" the elements; others are result contours.',
  }),
  view: Schema.optionalKey(
    Schema.Literals(RENDER_VIEWS).annotate({
      description: 'Camera: "iso" (default) or looking along an axis.',
    }),
  ),
  deformed: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: "Displacement scale for the deformed shape; 0 or omitted draws undeformed.",
    }),
  ),
  width: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 4096 })).annotate({
      description: "Image width in pixels (default 800).",
    }),
  ),
  height: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 4096 })).annotate({
      description: "Image height in pixels (default 600).",
    }),
  ),
})

export const SweepParameterSchema = Schema.Union([
  Schema.Struct({
    item: ITEM_ID,
    field: Schema.NonEmptyString.annotate({ description: 'The item field to vary, e.g. "value".' }),
  }),
  Schema.Struct({
    solidcraft: Schema.NonEmptyString.annotate({
      description: 'A SolidCraft parameter name, e.g. "wall_thickness".',
    }),
  }),
])

export const StudySweepSchema = Schema.Struct({
  cmd: Schema.Literal("study.sweep"),
  parameter: SweepParameterSchema.annotate({
    description:
      'What to vary: an item field {"item": "load-1", "field": "value"} or a SolidCraft parameter {"solidcraft": "wall_thickness"}.',
  }),
  values: Schema.NonEmptyArray(Schema.Union([Schema.String, Schema.Finite])).annotate({
    description:
      'Values to try, in the same format the field takes, e.g. ["250 N", "500 N", "750 N"]. The server enforces the user\'s sweep size limit.',
  }),
})

export const REPORT_FORMATS = ["html", "markdown", "pdf"] as const

export const ReportExportSchema = Schema.Struct({
  cmd: Schema.Literal("report.export"),
  path: Schema.NonEmptyString.annotate({
    description: 'Output file path, e.g. "bracket-report.html".',
  }),
  format: Schema.optionalKey(
    Schema.Literals(REPORT_FORMATS).annotate({ description: 'Report format (default "html").' }),
  ),
})

export const StudySaveSchema = Schema.Struct({
  cmd: Schema.Literal("study.save"),
  path: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "Where to write the *.loadpath.json file; omit to save over the current file.",
    }),
  ),
})

export const StudyOpenSchema = Schema.Struct({
  cmd: Schema.Literal("study.open"),
  path: Schema.NonEmptyString.annotate({ description: "A *.loadpath.json study file." }),
})

const HistoryEntryIdSchema = Schema.String.check(
  Schema.isPattern(/^h-[1-9][0-9]*$/, {
    message: 'History entry ids look like "h-3"; take one from the study history.',
  }),
)

/** `steps` and `to` are two ways to say how far to move; giving both is ambiguous. */
const historyMove = <C extends "history.undo" | "history.redo">(cmd: C, verb: string) =>
  Schema.Struct({
    cmd: Schema.Literal(cmd),
    steps: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
        description: `How many changes to ${verb} in one step (default 1).`,
      }),
    ),
    to: Schema.optionalKey(
      HistoryEntryIdSchema.annotate({
        description: `A history entry id, e.g. "h-4": ${verb} every change up to and including it in one step.`,
      }),
    ),
  }).check(
    Schema.makeFilter(
      (c) =>
        c.steps === undefined ||
        c.to === undefined ||
        `give "steps" or "to", not both, e.g. {"cmd": "${cmd}", "steps": 2}.`,
    ),
  )

export const HistoryUndoSchema = historyMove("history.undo", "undo")
export const HistoryRedoSchema = historyMove("history.redo", "redo")

/**
 * Pause or resume every agent connected to this session. While paused, commands from authors of
 * kind "agent" fail with AgentsPaused; people keep working. Only a person can send it.
 */
export const AgentsPauseSchema = Schema.Struct({
  cmd: Schema.Literal("agents.pause"),
  paused: Schema.Boolean.annotate({
    description: "true to pause agents, false to let them continue.",
  }),
})

/**
 * Cancel the running mesh or solve (study.run or study.sweep): its child processes are killed,
 * its scratch files removed, and the study and last results stay as they were before it. Allowed
 * while Busy, from people and agents. Never recorded in history.
 */
export const StudyCancelSchema = Schema.Struct({ cmd: Schema.Literal("study.cancel") })

// ---------------------------------------------------------------------------------------------
// Unions and types

export const MutatingCommandSchema = Schema.Union([
  GeometryImportSchema,
  StudyNewSchema,
  SelectionNameSchema,
  SelectionRemoveSchema,
  MaterialLibrarySchema,
  MaterialCustomSchema,
  SupportAddSchema,
  ForceLoadSchema,
  PressureLoadSchema,
  GravityLoadSchema,
  BearingLoadSchema,
  RemoteLoadSchema,
  MeshSetSchema,
  MeshRefineSchema,
  StudySetSchema,
  ItemUpdateSchema,
  ItemRemoveSchema,
  ItemSuppressSchema,
]).annotate({ identifier: "MutatingCommand" })

export const ReadCommandSchema = Schema.Union([
  GeometryQuerySchema,
  StudyCheckSchema,
  StudyRunSchema,
  ResultsSummarySchema,
  ResultsProbeSchema,
  ResultsRenderSchema,
  StudySweepSchema,
  ReportExportSchema,
  StudySaveSchema,
  StudyOpenSchema,
  HistoryUndoSchema,
  HistoryRedoSchema,
  AgentsPauseSchema,
  StudyCancelSchema,
]).annotate({ identifier: "ReadCommand" })

export const CommandSchema = Schema.Union([MutatingCommandSchema, ReadCommandSchema]).annotate({
  identifier: "Command",
})

export type GeometryImport = typeof GeometryImportSchema.Type
export type SelectionName = typeof SelectionNameSchema.Type
export type SelectionRemove = typeof SelectionRemoveSchema.Type
export type StudyNew = typeof StudyNewSchema.Type
export type MaterialAssign = typeof MaterialAssignSchema.Type
export type SupportAdd = typeof SupportAddSchema.Type
export type ForceLoad = typeof ForceLoadSchema.Type
export type PressureLoad = typeof PressureLoadSchema.Type
export type GravityLoad = typeof GravityLoadSchema.Type
export type BearingLoad = typeof BearingLoadSchema.Type
export type RemoteLoad = typeof RemoteLoadSchema.Type
export type LoadAdd = typeof LoadAddSchema.Type
export type MeshSet = typeof MeshSetSchema.Type
export type MeshRefine = typeof MeshRefineSchema.Type
export type StudySet = typeof StudySetSchema.Type
export type ItemUpdate = typeof ItemUpdateSchema.Type
export type ItemRemove = typeof ItemRemoveSchema.Type
export type ItemSuppress = typeof ItemSuppressSchema.Type
export type GeometryQuery = typeof GeometryQuerySchema.Type
export type ResultsProbe = typeof ResultsProbeSchema.Type
export type ResultsRender = typeof ResultsRenderSchema.Type
export type StudySweep = typeof StudySweepSchema.Type
export type ReportExport = typeof ReportExportSchema.Type
export type StudySave = typeof StudySaveSchema.Type
export type StudyOpen = typeof StudyOpenSchema.Type
export type HistoryUndo = typeof HistoryUndoSchema.Type
export type HistoryRedo = typeof HistoryRedoSchema.Type
export type AgentsPause = typeof AgentsPauseSchema.Type
export type StudyCancel = typeof StudyCancelSchema.Type

export type MutatingCommand = typeof MutatingCommandSchema.Type
export type ReadCommand = typeof ReadCommandSchema.Type
export type Command = typeof CommandSchema.Type
/** The JSON form of a command, as sent over the wire and stored in files. */
export type CommandJson = typeof CommandSchema.Encoded
export type MutatingCommandJson = typeof MutatingCommandSchema.Encoded

export type CommandName = Command["cmd"]
export type MutatingCommandName = MutatingCommand["cmd"]

/** Encode a decoded command back to its JSON form (unit strings as the author wrote them). */
export const encodeCommand = (command: Command): CommandJson =>
  Schema.encodeSync(CommandSchema)(command)
