import { Effect, Result, Schema, SchemaGetter, SchemaIssue } from "effect"
import { loadpathError } from "./errors"
import {
  FaceIdSchema,
  FixedDirectionSchema,
  type UnitVec3,
  type Vec3,
  Vec3Schema,
  cross,
  dot,
  normalise,
  scale,
  sub,
} from "./geometry"
import { LengthSchema, rangeSchema } from "./quantities"
import { isRecord, stringCodec, withBy } from "./schema-util"
import {
  type FaceExpression,
  FaceExpressionSchema,
  formatFaceExpression,
  looksLikeFaceExpression,
} from "./selector-grammar"
import { quoteList } from "./text"

/*
 * A selector is how commands refer to geometry (supports, loads, refinements, probes):
 *   1. a name: "hole3", "face.top", "f12", a hole pattern or pocket "bolts1", "pocket2", a named
 *      set "holes.mount", "holes.mount[*]", "holes.mount[0]"
 *   2. explicit face ids: { "faces": ["f12", "f13"] }
 *   3. several names: { "names": ["hole1", "hole3"] } (what the UI sends when the user picks
 *      several features, so sentences keep the names)
 *   4. a query: { "query": { "kind": "hole", "diameter": "8 mm ± 0.5 mm", "largest": 2 } }, or
 *      its CadQuery-style alias { "query": ">Z[-2]" } (see selector-grammar.ts)
 */

/** `member`: null for the bare name, "all" for `[*]`, a zero-based index for `[n]`. */
export interface NameSelector {
  readonly by: "name"
  readonly name: string
  readonly member: "all" | number | null
}

const NAME_RE = /^([A-Za-z][A-Za-z0-9_.+-]*)(?:\[(\*|[0-9]+)\])?$/

export const formatNameSelector = (s: NameSelector): string =>
  s.member === null ? s.name : `${s.name}[${s.member === "all" ? "*" : s.member}]`

export const NameSelectorSchema = stringCodec<NameSelector>({
  identifier: "NameSelector",
  description:
    'A geometry name: a derived feature ("hole1", "boss1", "face.top", "face.+X", "faces.+Z"), a pattern or pocket ("bolts1", "pocket1"), a face id ("f12"), or a named set ("holes.mount"). Append [*] for every member or [n] for one (zero-based).',
  examples: ["face.top", "holes.mount[*]", "hole1"],
  is: (u): u is NameSelector => isRecord(u) && u["by"] === "name",
  parse: (s) => {
    const match = NAME_RE.exec(s.trim())
    if (match === null || match[1] === undefined) {
      return Result.fail(
        loadpathError(
          "SelectorInvalid",
          `"${s}" is not a valid geometry name.`,
          looksLikeFaceExpression(s)
            ? `CadQuery-style selectors go in a query: {"query": ${JSON.stringify(s.trim())}}.`
            : 'Names start with a letter and may contain letters, digits, ".", "_", "+", "-", optionally followed by [*] or [n], e.g. "holes.mount[0]". Run geometry.query to list names.',
        ),
      )
    }
    const index = match[2]
    return Result.succeed({
      by: "name",
      name: match[1],
      member: index === undefined ? null : index === "*" ? "all" : Number(index),
    })
  },
  format: formatNameSelector,
})

export const FacesSelectorSchema = withBy(
  "faces",
  Schema.Struct({
    faces: Schema.NonEmptyArray(FaceIdSchema).annotate({
      description: 'Explicit face ids from the geometry index, e.g. ["f12", "f13"].',
    }),
  }),
)
export type FacesSelector = typeof FacesSelectorSchema.Type

export const NamesSelectorSchema = withBy(
  "names",
  Schema.Struct({
    names: Schema.NonEmptyArray(NameSelectorSchema).annotate({
      description:
        'Several geometry names at once, each as a name selector would take it, e.g. ["hole1", "hole3"] or ["holes.mount[*]", "face.top"]. The target is every face they name.',
    }),
  }),
)
export type NamesSelector = typeof NamesSelectorSchema.Type

export const QUERY_KINDS = [
  "hole",
  "boss",
  "face",
  "plane",
  "cylinder",
  "cone",
  "sphere",
  "torus",
  "bspline",
  "other",
] as const
export type QueryKind = (typeof QUERY_KINDS)[number]

/**
 * Words agents and people write for a kind, each meaning exactly one kind. Ambiguous words
 * ("round" could be a hole, a boss or a cylinder) are left out on purpose. Decoding replaces an
 * alias with its kind, so nothing past the boundary (or in a saved study) ever sees an alias.
 */
export const QUERY_KIND_ALIASES = {
  holes: "hole",
  bosses: "boss",
  faces: "face",
  planes: "plane",
  planar: "plane",
  flat: "plane",
  cylinders: "cylinder",
  cylindrical: "cylinder",
  cones: "cone",
  conical: "cone",
  spheres: "sphere",
  spherical: "sphere",
  toroidal: "torus",
} as const satisfies Readonly<Record<string, QueryKind>>
type QueryKindAlias = keyof typeof QUERY_KIND_ALIASES

const isAlias = (word: string): word is QueryKindAlias => Object.hasOwn(QUERY_KIND_ALIASES, word)

const isQueryKind = Schema.is(Schema.Literals(QUERY_KINDS))

/** The kind a word names: a kind itself, or a plural or adjective of one. */
const kindOfWord = (word: string): QueryKind | undefined =>
  isAlias(word) ? QUERY_KIND_ALIASES[word] : isQueryKind(word) ? word : undefined

const isKindWord = (word: string): boolean => kindOfWord(word) !== undefined

const QueryKindSchema = Schema.String.check(
  Schema.makeFilter(isKindWord, {
    // Errors and the JSON Schema list the kinds only; the aliases are a convenience, not the
    // vocabulary, so tools/list and the command catalog show the ten kinds.
    expected: `one of ${quoteList(QUERY_KINDS)}`,
    toJsonSchema: () => ({ enum: [...QUERY_KINDS] }),
  }),
)
  .annotate({
    description:
      'What to find: "hole" (concave cylinder groups), "boss" (convex cylinder groups), "face" (any face, the default), or a surface type "plane", "cylinder", "cone", "sphere", "torus", "bspline", "other". Holes and bosses are returned as whole features. Plurals and adjectives such as "holes" or "planar" mean the same kind.',
  })
  .pipe(
    Schema.decodeTo(Schema.Literals(QUERY_KINDS), {
      decode: SchemaGetter.transformEffect((word) => {
        const kind = kindOfWord(word)
        return kind === undefined
          ? Effect.fail(new SchemaIssue.InvalidValue(undefined, word))
          : Effect.succeed(kind)
      }),
      encode: SchemaGetter.transform((kind) => kind),
    }),
  )

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))

export const QuerySchema = Schema.Struct({
  kind: Schema.optionalKey(QueryKindSchema),
  diameter: Schema.optionalKey(rangeSchema("length")),
  radius: Schema.optionalKey(rangeSchema("length")),
  area: Schema.optionalKey(rangeSchema("area")),
  normal: Schema.optionalKey(
    FixedDirectionSchema.annotate({
      description:
        'Planar faces whose outward normal points this way (within 5°); for holes, bosses and cylinders, those whose axis is parallel to it. E.g. "+Z".',
    }),
  ),
  near: Schema.optionalKey(
    Vec3Schema.annotate({
      description:
        "Order matches by distance from this point [x, y, z] in mm, closest first. Combine with count: 1 for the single closest.",
    }),
  ),
  largest: Schema.optionalKey(
    Count.annotate({
      description: "Keep only the N largest matches (by diameter for holes/bosses, else area).",
    }),
  ),
  smallest: Schema.optionalKey(
    Count.annotate({
      description: "Keep only the N smallest matches (by diameter for holes/bosses, else area).",
    }),
  ),
  count: Schema.optionalKey(
    Count.annotate({
      description: "Keep only the first N matches after ordering (use with near).",
    }),
  ),
}).check(
  Schema.makeFilter(
    (q) =>
      q.largest === undefined ||
      q.smallest === undefined ||
      'Use either "largest" or "smallest", not both.',
  ),
)
export type Query = typeof QuerySchema.Type

/** A query object, or its CadQuery-style string alias decoded into a FaceExpression. */
export const AnyQuerySchema = Schema.Union([FaceExpressionSchema, QuerySchema]).annotate({
  expected:
    'a query object such as {"kind": "hole"} or a CadQuery-style selector string such as ">Z[-2]"',
})
export type AnyQuery = Query | FaceExpression

export const QuerySelectorSchema = withBy("query", Schema.Struct({ query: AnyQuerySchema }))
export type QuerySelector = typeof QuerySelectorSchema.Type

const SelectorUnion = Schema.Union([
  NameSelectorSchema,
  FacesSelectorSchema,
  NamesSelectorSchema,
  QuerySelectorSchema,
]).annotate({
  identifier: "Selector",
  expected:
    'a selector: a name ("face.top", "hole1", "holes.mount[*]"), {"names": ["hole1", "hole3"]}, {"faces": ["f12"]}, or {"query": {...}}',
  description:
    'Which geometry: a name string ("face.top", "hole1", "holes.mount[*]"), several names {"names": ["hole1", "hole3"]}, explicit ids {"faces": ["f12"]}, or a query {"query": {"kind": "hole", "diameter": "8 mm ± 0.5 mm"}} (or a CadQuery-style string {"query": "%CYLINDER and |Z"}). Run geometry.query to discover names.',
})
/** Named so every command that holds a selector stays small enough for the compiler to write. */
export interface SelectorCodec extends Schema.Union<typeof SelectorUnion.members> {}
export const SelectorSchema: SelectorCodec = SelectorUnion
export type Selector = typeof SelectorSchema.Type

/*
 * A patch: a disc or rectangle on one planar face, which the mesher imprints so a support or
 * load can act on part of a face without editing the CAD (a clamp pad, a bolt-head footprint, a
 * contact patch). Only support and load targets take one (TargetSelectorSchema).
 */

const PatchOn = NameSelectorSchema.annotate({
  description: 'The one flat face the patch lies on: "face.top", a named set or a face id "f12".',
})
const PatchCenter = Vec3Schema.annotate({ description: "Centre of the patch on that face, mm." })
/** A key the other shape has may not be given too: exactly one of radius and size. */
const Absent = Schema.optionalKey(Schema.Never)

const DiscPatchSchema = Schema.Struct({
  on: PatchOn,
  center: PatchCenter,
  radius: LengthSchema.annotate({ description: 'Radius of a disc patch, e.g. "5 mm".' }),
  size: Absent,
})
const RectanglePatchSchema = Schema.Struct({
  on: PatchOn,
  center: PatchCenter,
  size: Schema.Tuple([LengthSchema, LengthSchema]).annotate({
    description:
      'A rectangle patch\'s sides, e.g. ["20 mm", "10 mm"]: the first along the face\'s u axis (world X laid into the face, or Y when the face faces X), the second across it.',
  }),
  radius: Absent,
})

export const PatchSchema = Schema.Union([DiscPatchSchema, RectanglePatchSchema]).annotate({
  expected:
    'a patch {"on": "face.top", "center": [x, y, z], "radius": "5 mm"} or with "size": ["20 mm", "10 mm"] instead of radius (not both)',
})
export type Patch = typeof PatchSchema.Type

export const PatchSelectorSchema = withBy(
  "patch",
  Schema.Struct({
    patch: PatchSchema.annotate({
      description:
        "Part of one flat face, imprinted into the mesh: a disc (radius) or a rectangle (size) about a centre on it. For a clamp pad, a bolt head's footprint or a contact patch.",
    }),
  }),
)
export type PatchSelector = typeof PatchSelectorSchema.Type

/** What supports and loads target: any selector, or a patch on one face. */
const TargetSelectorUnion = Schema.Union([
  NameSelectorSchema,
  FacesSelectorSchema,
  NamesSelectorSchema,
  QuerySelectorSchema,
  PatchSelectorSchema,
]).annotate({
  identifier: "TargetSelector",
  expected:
    'a selector: a name ("face.top", "hole1", "holes.mount[*]"), {"names": [...]}, {"faces": [...]}, {"query": {...}}, or {"patch": {"on": "face.top", "center": [x, y, z], "radius": "5 mm"}}',
  description:
    'Which geometry, as geometry.query takes it (a name, {"names": [...]}, {"faces": [...]}, {"query": {...}}), or part of one flat face: {"patch": {"on": "face.top", "center": [x, y, z], "radius": "5 mm"}} (a disc) or "size": ["20 mm", "10 mm"] (a rectangle).',
})
export interface TargetSelectorCodec extends Schema.Union<typeof TargetSelectorUnion.members> {}
export const TargetSelectorSchema: TargetSelectorCodec = TargetSelectorUnion
export type TargetSelector = typeof TargetSelectorSchema.Type

/** A patch's outline: a disc of `radius`, or a rectangle `width` along u by `height` along v. */
export type PatchShape =
  | { readonly kind: "disc"; readonly radius: number }
  | { readonly kind: "rectangle"; readonly width: number; readonly height: number }

export const patchShape = (p: Patch): PatchShape =>
  "radius" in p && p.radius !== undefined
    ? { kind: "disc", radius: p.radius.value }
    : { kind: "rectangle", width: p.size[0].value, height: p.size[1].value }

/** A patch's frame on a face of outward normal `normal`: u is world X laid into the face, or Y. */
export interface PatchFrame {
  readonly u: UnitVec3
  readonly v: UnitVec3
  readonly normal: UnitVec3
}

export const patchFrame = (normal: Vec3): PatchFrame | null => {
  const n = normalise(normal)
  if (n === null) return null
  const ref: Vec3 = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]
  const u = normalise(sub(ref, scale(n, dot(ref, n))))
  const v = u === null ? null : normalise(cross(n, u))
  return u === null || v === null ? null : { u, v, normal: n }
}

/** Points along a patch's outline (`n` per disc, per rectangle side), in the face's plane. */
export const patchOutline = (
  center: Vec3,
  shape: PatchShape,
  frame: PatchFrame,
  n = 32,
): readonly Vec3[] => {
  const at = (a: number, b: number): Vec3 => [
    center[0] + a * frame.u[0] + b * frame.v[0],
    center[1] + a * frame.u[1] + b * frame.v[1],
    center[2] + a * frame.u[2] + b * frame.v[2],
  ]
  if (shape.kind === "disc")
    return Array.from({ length: n }, (_, i) => {
      const t = (2 * Math.PI * i) / n
      return at(shape.radius * Math.cos(t), shape.radius * Math.sin(t))
    })
  const w = shape.width / 2
  const h = shape.height / 2
  const corners: readonly (readonly [number, number])[] = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ]
  const steps = Math.max(1, Math.round(n / 4))
  return corners.flatMap(([a0, b0], i) => {
    const [a1, b1] = corners[(i + 1) % 4] ?? corners[0] ?? [0, 0]
    return Array.from({ length: steps }, (_, k) =>
      at(a0 + ((a1 - a0) * k) / steps, b0 + ((b1 - b0) * k) / steps),
    )
  })
}

/** Whether `p` (on the face's plane) lies inside the patch. */
export const insidePatch = (
  p: Vec3,
  center: Vec3,
  shape: PatchShape,
  frame: PatchFrame,
  tolerance = 0,
): boolean => {
  const d = sub(p, center)
  const a = dot(d, frame.u)
  const b = dot(d, frame.v)
  return shape.kind === "disc"
    ? Math.hypot(a, b) <= shape.radius + tolerance
    : Math.abs(a) <= shape.width / 2 + tolerance && Math.abs(b) <= shape.height / 2 + tolerance
}

/** A patch's area, mm². */
export const patchArea = (shape: PatchShape): number =>
  shape.kind === "disc" ? Math.PI * shape.radius ** 2 : shape.width * shape.height

const formatPatch = (p: Patch): string =>
  "radius" in p && p.radius !== undefined
    ? `R${p.radius.text} patch on ${formatNameSelector(p.on)}`
    : `${p.size[0].text} × ${p.size[1].text} patch on ${formatNameSelector(p.on)}`

/** Short human form of a selector for sentences and errors. */
export const formatSelector = (s: TargetSelector): string => {
  switch (s.by) {
    case "patch":
      return formatPatch(s.patch)
    case "name":
      return formatNameSelector(s)
    case "names":
      return s.names.map(formatNameSelector).join(", ")
    case "faces":
      return s.faces.length <= 3 ? s.faces.join(", ") : `${s.faces.length} faces`
    case "query":
      return formatQuery(s.query)
  }
}

const formatQuery = (q: AnyQuery): string => {
  if ("op" in q) return `"${formatFaceExpression(q)}"`
  const parts: string[] = []
  if (q.largest !== undefined) parts.push(`${q.largest} largest`)
  if (q.smallest !== undefined) parts.push(`${q.smallest} smallest`)
  parts.push(q.kind === undefined ? "faces" : q.kind === "face" ? "faces" : `${q.kind}s`)
  if (q.diameter !== undefined) parts.push(`⌀${q.diameter.text}`)
  if (q.radius !== undefined) parts.push(`R${q.radius.text}`)
  if (q.area !== undefined) parts.push(`area ${q.area.text}`)
  if (q.normal !== undefined) parts.push(`facing ${q.normal.label ?? "vector"}`)
  if (q.near !== undefined) parts.push(`near (${q.near.join(", ")})`)
  if (q.count !== undefined) parts.push(`first ${q.count}`)
  return parts.join(" ")
}
