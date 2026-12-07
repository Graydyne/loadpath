import { Result, Schema } from "effect"
import { loadpathError } from "../errors"
import { Vec3Schema } from "../geometry"
import { LengthSchema } from "../quantities"
import { hasKey, stringCodec, withBy } from "../schema-util"
import { type Quantity, parseQuantity } from "../units"
import { OptionalName, target } from "./shared"

/* mesh.set and mesh.refine. */

export const MESH_PRESETS = ["auto", "coarse", "fine"] as const
/**
 * A preset older versions offered with the same size as "auto". Study files that saved it are
 * migrated on load (`@loadpath/study` file.ts); a command that sends it is pointed to "auto".
 */
export const RETIRED_MEDIUM_PRESET = "medium"
export type MeshPreset = (typeof MESH_PRESETS)[number]

export type MeshSize =
  { readonly preset: MeshPreset } | { readonly preset: null; readonly size: Quantity<"length"> }

const isMeshPreset = (s: string): s is MeshPreset => (MESH_PRESETS as readonly string[]).includes(s)

export const MeshSizeSchema = stringCodec<MeshSize>({
  identifier: "MeshSize",
  description:
    'Global element size: "auto" (recommended: bbox diagonal / 40, refined for small features), "coarse" (2× auto), "fine" (half of auto), or a length such as "2 mm".',
  examples: ["auto", "2 mm"],
  is: hasKey<MeshSize>("preset"),
  parse: (s) => {
    const trimmed = s.trim()
    if (isMeshPreset(trimmed)) return Result.succeed({ preset: trimmed })
    if (trimmed === RETIRED_MEDIUM_PRESET)
      return Result.fail(
        loadpathError(
          "QuantityInvalid",
          'There is no "medium" mesh size any more: it was the same as "auto".',
          'Use "auto", or "coarse" or "fine" for a mesh twice or half its size.',
        ),
      )
    return Result.mapError(
      Result.map(parseQuantity(trimmed, "length", "positive"), (size) => ({
        preset: null,
        size,
      })),
      (e) =>
        loadpathError(
          e._tag,
          `${e.message.replace(/\.$/, "")} (mesh size must be "auto", "coarse", "fine" or a length).`,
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

const RefineSize = LengthSchema.annotate({ description: 'Local element size, e.g. "0.5 mm".' })

/** Finer elements on and near faces. Decoded with `by: "faces"`; the wire form has no tag. */
export const MeshRefineFacesSchema = withBy(
  "faces",
  Schema.Struct({
    cmd: Schema.Literal("mesh.refine"),
    target: target("Faces to mesh finer, typically holes, fillets and load or support faces."),
    size: RefineSize,
    name: OptionalName,
  }),
  "MeshRefineFaces",
)

/** Finer elements inside a ball, wherever faces are. Decoded with `by: "around"`. */
export const MeshRefineBallSchema = withBy(
  "around",
  Schema.Struct({
    cmd: Schema.Literal("mesh.refine"),
    around: Schema.Struct({
      center: Vec3Schema.annotate({ description: "Centre of the ball [x, y, z] in mm." }),
      radius: LengthSchema.annotate({ description: 'Radius of the ball, e.g. "5 mm".' }),
    }).annotate({
      description:
        "A ball to mesh finer, for a spot that is not one face: a corner, an edge, a weld toe. Use instead of target.",
    }),
    size: RefineSize,
    name: OptionalName,
  }),
  "MeshRefineBall",
)

export const MeshRefineSchema = Schema.Union([MeshRefineFacesSchema, MeshRefineBallSchema])

/**
 * Mesh the study as it is set up, without solving: the mesh a following study.run reuses. Its
 * answer gives the element count, the size and the element quality.
 */
export const MeshGenerateSchema = Schema.Struct({ cmd: Schema.Literal("mesh.generate") })
export type MeshGenerate = typeof MeshGenerateSchema.Type

/** This family's setup commands, in the order the command unions list them. */
export const MESH_SETUP = [MeshSetSchema, MeshRefineSchema] as const

export type MeshSet = typeof MeshSetSchema.Type
export type MeshRefine = typeof MeshRefineSchema.Type
export type MeshRefineFaces = typeof MeshRefineFacesSchema.Type
export type MeshRefineBall = typeof MeshRefineBallSchema.Type
