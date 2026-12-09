import {
  commandText,
  type Axis,
  type Box,
  type FaceId,
  type FaceInfo,
  type Feature,
  type GeometryMatch,
  type GeometryQueryResult,
  type LoadpathError,
  type NameSelector,
  type Query,
  type QueryKind,
  type Patch,
  type Selector,
  type TargetSelector,
  type Vec3,
  add,
  closestMatches,
  cross,
  distance,
  dot,
  formatNameSelector,
  formatPoint,
  formatQuantity,
  loadpathError,
  normalise,
  quoteList,
  rangeContains,
  scale,
  sub,
  vecLength,
} from "@loadpath/contracts"
import { axisName, direction as axisWords } from "@loadpath/text"
import { Result } from "effect"
import { type DrawnFaces, drawnDistance } from "./drawn"
import { resolveFaceExpression } from "./face-expression"
import {
  FEATURE_ALIASES,
  type LoadedGeometry,
  faceNamed,
  faceRefOf,
  featureByName,
} from "./features"
import type { Member, NamedSet, NonEmpty } from "./model"
import type { PlaceGroup } from "./group-words"
import { bodyWords } from "./body-words"
import { faceName } from "./places"
import { patchFit, patchNeedsFlatFace, placePatch } from "./patch"

export interface ResolveContext {
  readonly geometry: LoadedGeometry
  readonly selections: readonly NamedSet[]
}

const QUERY_HINT = `Run ${commandText({ cmd: "geometry.query" })} to list holes, bosses, named faces and sets.`

const toNonEmpty = <A>(items: readonly A[]): NonEmpty<A> | null => {
  const [first, ...rest] = items
  return first === undefined ? null : [first, ...rest]
}

const memberOf = (
  geometry: LoadedGeometry,
  label: string,
  ids: readonly FaceId[],
): Member | null => {
  const faces = toNonEmpty(
    ids.flatMap((id) => {
      const face = geometry.faces.get(id)
      return face === undefined ? [] : [faceRefOf(face)]
    }),
  )
  return faces === null ? null : { label, faces }
}

const allNames = (ctx: ResolveContext): readonly string[] => [
  ...ctx.selections.map((s) => s.name),
  ...ctx.geometry.features.map((f) => f.name),
  ...ctx.geometry.places.groups.map((g) => g.handle),
  ...(ctx.geometry.index.bodies.length > 1 ? ctx.geometry.index.bodies.map((b) => b.handle) : []),
]

const pickMembers = (
  name: string,
  members: NonEmpty<Member>,
  selector: NameSelector,
): Result.Result<NonEmpty<Member>, LoadpathError> => {
  if (selector.member === null || selector.member === "all") return Result.succeed(members)
  const member = members[selector.member]
  return member === undefined
    ? Result.fail(
        loadpathError(
          "SelectorUnresolved",
          `"${formatNameSelector(selector)}" asks for member ${selector.member}, but "${name}" has ${members.length} member${members.length === 1 ? "" : "s"} (indices 0 to ${members.length - 1}).`,
          `Use "${name}[0]" to "${name}[${members.length - 1}]", or "${name}[*]" for all of them.`,
        ),
      )
    : Result.succeed([member])
}

const resolveName = (
  selector: NameSelector,
  ctx: ResolveContext,
): Result.Result<NonEmpty<Member>, LoadpathError> => {
  const set = ctx.selections.find((s) => s.name === selector.name)
  if (set !== undefined) {
    if (set.target.status === "lost") {
      return Result.fail(
        loadpathError(
          "SelectorUnresolved",
          `Named set "${set.name}" lost its faces when the geometry changed.`,
          `Redefine it with selection.name, or delete it with ${commandText({ cmd: "selection.remove", name: set.name })}. ${QUERY_HINT}`,
        ),
      )
    }
    return pickMembers(set.name, set.target.members, selector)
  }
  const feature = featureByName(ctx.geometry, selector.name)
  if (feature !== undefined) {
    const member = memberOf(ctx.geometry, feature.name, feature.faces)
    if (member !== null) return pickMembers(feature.name, [member], selector)
  }
  const group = ctx.geometry.places.groups.find((g) => g.handle === selector.name)
  if (group !== undefined) {
    const members = toNonEmpty(
      group.members.flatMap((m) => memberOf(ctx.geometry, m.label, m.faces) ?? []),
    )
    if (members !== null) return pickMembers(group.handle, members, selector)
  }
  // A body by its handle ("body2"): every face of it, as one member.
  const body = ctx.geometry.index.bodies.find((b) => b.handle === selector.name)
  if (body !== undefined) {
    const member = memberOf(ctx.geometry, bodyWords(ctx.geometry, body.id), body.faces)
    if (member !== null) return pickMembers(body.handle, [member], selector)
  }
  const face = faceNamed(ctx.geometry, selector.name)
  if (face !== undefined)
    return pickMembers(face.id, [{ label: face.id, faces: [faceRefOf(face)] }], selector)
  const suggestions = closestMatches(selector.name, [
    ...allNames(ctx),
    ...Object.keys(FEATURE_ALIASES),
  ])
  return Result.fail(
    loadpathError(
      "SelectorUnresolved",
      `Nothing is named "${selector.name}"${suggestions.length > 0 ? `; closest matches: ${quoteList(suggestions)}` : ""}.`,
      `Use an existing name${suggestions[0] === undefined ? "" : ` such as "${suggestions[0]}"`}, a face id, or a query. ${QUERY_HINT}`,
      { suggestions },
    ),
  )
}

/** Every member each name resolves to, in order; a member named twice counts once. */
const resolveNames = (
  names: NonEmpty<NameSelector>,
  ctx: ResolveContext,
): Result.Result<NonEmpty<Member>, LoadpathError> => {
  const members: Member[] = []
  for (const name of names) {
    const resolved = resolveName(name, ctx)
    if (Result.isFailure(resolved)) return resolved
    for (const member of resolved.success) {
      const key = member.faces.map((f) => f.id).join(",")
      if (!members.some((m) => m.faces.map((f) => f.id).join(",") === key)) members.push(member)
    }
  }
  const [first, ...rest] = members
  return first === undefined
    ? Result.fail(loadpathError("SelectorUnresolved", "No faces selected.", QUERY_HINT))
    : Result.succeed([first, ...rest])
}

const resolveFaces = (
  ids: NonEmpty<FaceId>,
  ctx: ResolveContext,
): Result.Result<NonEmpty<Member>, LoadpathError> => {
  const unknown = ids.filter((id) => !ctx.geometry.faces.has(id))
  if (unknown.length > 0) {
    const suggestions = unknown.flatMap((id) => closestMatches(id, ctx.geometry.faces.keys(), 2))
    return Result.fail(
      loadpathError(
        "SelectorUnresolved",
        `Face${unknown.length === 1 ? "" : "s"} ${quoteList(unknown)} ${unknown.length === 1 ? "does" : "do"} not exist in the current geometry (it has ${ctx.geometry.faces.size} faces).`,
        `Use face ids from the current geometry${suggestions.length > 0 ? ` (closest: ${quoteList(suggestions)})` : ""}, or a name or query that survives geometry changes. ${QUERY_HINT}`,
        { unknown, suggestions },
      ),
    )
  }
  const members = ids.flatMap((id) => {
    const member = memberOf(ctx.geometry, id, [id])
    return member === null ? [] : [member]
  })
  const nonEmpty = toNonEmpty(members)
  return nonEmpty === null
    ? Result.fail(loadpathError("SelectorUnresolved", "No faces selected.", QUERY_HINT))
    : Result.succeed(nonEmpty)
}

// ---------------------------------------------------------------------------------------------
// Queries

/** What a query can measure about an entity's surface. */
type Surface =
  | { readonly kind: "plane"; readonly normal: Vec3 }
  | { readonly kind: "cylinder"; readonly axis: Axis; readonly radius: number }
  | { readonly kind: "cone"; readonly axis: Axis }
  | { readonly kind: "sphere"; readonly radius: number }
  /** A torus, a freeform face, a face group or a lost face: only its box is known. */
  | { readonly kind: "none" }

/** One candidate for a query: a feature (hole, boss) or a single face. */
interface Entity {
  readonly label: string
  readonly kind: string
  readonly faces: NonEmpty<FaceId>
  readonly area: number
  readonly centroid: Vec3
  readonly bbox: Box
  readonly surface: Surface
}

const surfaceOf = (face: FaceInfo): Surface => {
  switch (face.kind) {
    case "plane":
      return { kind: "plane", normal: face.normal }
    case "cylinder":
      return { kind: "cylinder", axis: face.axis, radius: face.radius }
    case "cone":
      return { kind: "cone", axis: face.axis }
    case "sphere":
      return { kind: "sphere", radius: face.radius }
    case "torus":
    case "bspline":
    case "other":
      return { kind: "none" }
  }
}

const NO_SURFACE: Surface = { kind: "none" }

const radiusOf = (s: Surface): number | null =>
  s.kind === "cylinder" || s.kind === "sphere" ? s.radius : null

const NORMAL_COS = Math.cos((5 * Math.PI) / 180)

const faceEntity = (face: FaceInfo): Entity => ({
  label: face.id,
  kind: face.kind,
  faces: [face.id],
  area: face.area,
  centroid: face.centroid,
  bbox: face.bbox,
  surface: surfaceOf(face),
})

const featureEntity = (feature: Feature, geometry: LoadedGeometry): Entity => {
  const boxes = feature.faces.flatMap((id) => {
    const face = geometry.faces.get(id)
    return face === undefined ? [] : [face.bbox]
  })
  const common = {
    label: feature.name,
    kind: feature.kind,
    faces: feature.faces,
    area: feature.area,
    centroid: feature.centroid,
    bbox: mergeBoxes(boxes, feature.centroid),
  }
  return {
    ...common,
    surface:
      feature.kind === "planar"
        ? { kind: "plane", normal: feature.normal }
        : { kind: "cylinder", axis: feature.axis, radius: feature.radius },
  }
}

const candidatesFor = (
  kind: QueryKind | undefined,
  geometry: LoadedGeometry,
): readonly Entity[] => {
  if (kind === "hole" || kind === "boss") {
    return geometry.features.filter((f) => f.kind === kind).map((f) => featureEntity(f, geometry))
  }
  const faces = geometry.index.faces
  return (kind === undefined || kind === "face" ? faces : faces.filter((f) => f.kind === kind)).map(
    faceEntity,
  )
}

const mergeBoxes = (boxes: readonly Box[], fallback: Vec3): Box =>
  boxes.length === 0
    ? { min: fallback, max: fallback }
    : {
        min: [
          Math.min(...boxes.map((b) => b.min[0])),
          Math.min(...boxes.map((b) => b.min[1])),
          Math.min(...boxes.map((b) => b.min[2])),
        ],
        max: [
          Math.max(...boxes.map((b) => b.max[0])),
          Math.max(...boxes.map((b) => b.max[1])),
          Math.max(...boxes.map((b) => b.max[2])),
        ],
      }

/** Whether `distanceTo` measures this entity to its surface rather than to its bounding box. */
const measuredBySurface = (e: Entity, drawn: DrawnFaces): boolean =>
  e.surface.kind === "plane" || e.surface.kind === "cylinder" || drawn.has(e.faces[0])

const boxDistance = (box: Box, p: Vec3): number =>
  Math.hypot(...([0, 1, 2] as const).map((i) => Math.max(box.min[i] - p[i], 0, p[i] - box.max[i])))

/**
 * How far `p` is from an entity: from a plane's or cylinder's own surface, from any other face's
 * drawn triangles, or from its bounding box (a lower bound) when the session has no triangles.
 * Holes and bosses are regions, so a point inside one's box (on its axis, say) is at it.
 */
const distanceTo = (e: Entity, p: Vec3, drawn: DrawnFaces): number => {
  const box = boxDistance(e.bbox, p)
  if (e.kind === "hole" || e.kind === "boss") return box
  const s = e.surface
  switch (s.kind) {
    case "plane": {
      const n = normalise(s.normal) ?? s.normal
      return Math.max(box, Math.abs(dot(n, sub(p, e.centroid))))
    }
    case "cylinder": {
      const d = normalise(s.axis.direction) ?? s.axis.direction
      return Math.max(box, Math.abs(vecLength(cross(sub(p, s.axis.origin), d)) - s.radius))
    }
    case "cone":
    case "sphere":
    case "none": {
      const corners = drawn.get(e.faces[0])
      return corners === undefined ? box : Math.max(box, drawnDistance(corners, p))
    }
  }
}

/** Distances closer than this fraction of the part's diagonal are equal. */
const TIE_FRACTION = 1e-6

/** Holes and bosses compare by diameter; faces by area. A query never mixes the two kinds. */
const sizeOf = (e: Entity): number =>
  e.kind === "hole" || e.kind === "boss" ? (radiusOf(e.surface) ?? 0) : e.area

const facesNormal = (e: Entity, direction: Vec3): boolean => {
  const s = e.surface
  switch (s.kind) {
    case "plane":
      return dot(normalise(s.normal) ?? s.normal, direction) >= NORMAL_COS
    case "cylinder":
    case "cone":
      return Math.abs(dot(normalise(s.axis.direction) ?? s.axis.direction, direction)) >= NORMAL_COS
    case "sphere":
    case "none":
      return false
  }
}

interface Filter {
  readonly description: string
  readonly keep: (e: Entity) => boolean
  /** The value shown for near misses, e.g. "⌀6.6 mm". */
  readonly show: (e: Entity) => string | null
  /** What to change when this filter keeps nothing. */
  readonly widen: string
}

const BAND_FIX = 'Widen the band (e.g. "± 0.5 mm") or pick one of the candidates by name.'

/** A face's normal ("normal +Y") or a hole's axis ("axis Y"), for near misses. */
const orientationOf = (e: Entity): string | null => {
  const s = e.surface
  switch (s.kind) {
    case "plane":
      return `normal ${axisWords(normalise(s.normal) ?? s.normal)}`
    case "cylinder":
    case "cone":
      return `axis ${axisName(normalise(s.axis.direction) ?? s.axis.direction)}`
    case "sphere":
    case "none":
      return null
  }
}

const describeKind = (kind: QueryKind | undefined): string =>
  kind === undefined || kind === "face"
    ? "faces"
    : `${kind} ${kind === "hole" || kind === "boss" ? "features" : "faces"}`

const applyFilters = (
  query: Query,
  candidates: readonly Entity[],
): Result.Result<readonly Entity[], LoadpathError> => {
  const filters: Filter[] = []
  const { diameter, radius, area, normal } = query
  if (diameter !== undefined)
    filters.push({
      description: `diameter ${diameter.text}`,
      keep: (e) => {
        const r = radiusOf(e.surface)
        return r !== null && rangeContains(diameter, 2 * r)
      },
      show: (e) => {
        const r = radiusOf(e.surface)
        return r === null ? null : `⌀${formatQuantity(2 * r, "length")}`
      },
      widen: BAND_FIX,
    })
  if (radius !== undefined)
    filters.push({
      description: `radius ${radius.text}`,
      keep: (e) => {
        const r = radiusOf(e.surface)
        return r !== null && rangeContains(radius, r)
      },
      show: (e) => {
        const r = radiusOf(e.surface)
        return r === null ? null : `R${formatQuantity(r, "length")}`
      },
      widen: BAND_FIX,
    })
  if (area !== undefined)
    filters.push({
      description: `area ${area.text}`,
      keep: (e) => rangeContains(area, e.area),
      show: (e) => formatQuantity(e.area, "area"),
      widen: BAND_FIX,
    })
  if (normal !== undefined)
    filters.push({
      description: `normal ${normal.label ?? `[${normal.vector.join(", ")}]`}`,
      keep: (e) => facesNormal(e, normal.vector),
      show: orientationOf,
      widen:
        "Use the normal of one of the candidates (a hole's normal is its axis), drop normal, or pick a candidate by name.",
    })
  let remaining = candidates
  if (remaining.length === 0) {
    return Result.fail(
      loadpathError(
        "SelectorUnresolved",
        `The geometry has no ${describeKind(query.kind)}.`,
        `Try another kind (e.g. "face" or "cylinder"). ${QUERY_HINT}`,
      ),
    )
  }
  for (const filter of filters) {
    const kept = remaining.filter(filter.keep)
    if (kept.length === 0) {
      const nearMisses = remaining
        .map((e) => ({ e, shown: filter.show(e) }))
        .filter((x): x is { e: Entity; shown: string } => x.shown !== null)
        .slice(0, 5)
        .map((x) => `${x.e.label} (${x.shown})`)
      return Result.fail(
        loadpathError(
          "SelectorUnresolved",
          `${remaining.length} ${describeKind(query.kind)} matched so far, but none has ${filter.description}${nearMisses.length > 0 ? `. Closest candidates: ${nearMisses.join(", ")}` : ""}.`,
          `${filter.widen} ${QUERY_HINT}`,
          { candidates: nearMisses },
        ),
      )
    }
    remaining = kept
  }
  return Result.succeed(remaining)
}

interface Ranked {
  readonly entity: Entity
  readonly distance: number
}

const placeOf = (e: Entity, geometry: LoadedGeometry): string =>
  e.kind === "hole" || e.kind === "boss" ? e.label : faceName(geometry.places, e.faces[0])

/** `count` would keep some of a group of equally close entities and drop the rest arbitrarily. */
const tieError = (
  query: Query,
  near: Vec3,
  ranked: readonly Ranked[],
  count: number,
  geometry: LoadedGeometry,
): LoadpathError | null => {
  const tolerance = TIE_FRACTION * geometry.diagonal
  const last = ranked[count - 1]
  const next = ranked[count]
  if (last === undefined || next === undefined || next.distance - last.distance > tolerance)
    return null
  const tied = ranked.filter((r) => Math.abs(r.distance - last.distance) <= tolerance)
  const before = ranked.findIndex((r) => tied.includes(r))
  const places = tied.map((r) => placeOf(r.entity, geometry))
  const boxed = tied.some(
    (r) =>
      r.entity.kind !== "hole" &&
      r.entity.kind !== "boss" &&
      !measuredBySurface(r.entity, geometry.drawn),
  )
  return loadpathError(
    "SelectorUnresolved",
    `${tied.length} ${describeKind(query.kind)} are equally close (${formatQuantity(last.distance, "length")}) to ${formatPoint(near)}: ${places.join("; ")}. "count": ${count} would keep ${count - before} of them and drop the rest arbitrarily.${boxed ? " Without its drawn triangles a curved face other than a cylinder is measured to its bounding box, so a point inside the box is 0 mm from it." : ""}`,
    `Ask for all of them with "count": ${before + tied.length}, add a "kind" or "normal" filter that only the one you mean passes, or give a point that only it passes through.`,
    { tied: places, distance: last.distance },
  )
}

const orderAndTrim = (
  query: Query,
  entities: readonly Entity[],
  geometry: LoadedGeometry,
): Result.Result<readonly Entity[], LoadpathError> => {
  let result = [...entities]
  if (query.largest !== undefined)
    result = result.toSorted((a, b) => sizeOf(b) - sizeOf(a)).slice(0, query.largest)
  if (query.smallest !== undefined)
    result = result.toSorted((a, b) => sizeOf(a) - sizeOf(b)).slice(0, query.smallest)
  const { near, count } = query
  if (near === undefined)
    return Result.succeed(count === undefined ? result : result.slice(0, count))
  const ranked = result
    .map((entity) => ({ entity, distance: distanceTo(entity, near, geometry.drawn) }))
    .toSorted(
      (a, b) =>
        a.distance - b.distance ||
        distance(a.entity.centroid, near) - distance(b.entity.centroid, near),
    )
  if (count === undefined) return Result.succeed(ranked.map((r) => r.entity))
  const tie = tieError(query, near, ranked, count, geometry)
  return tie === null
    ? Result.succeed(ranked.slice(0, count).map((r) => r.entity))
    : Result.fail(tie)
}

const runQuery = (
  query: Query,
  geometry: LoadedGeometry,
): Result.Result<NonEmpty<Entity>, LoadpathError> =>
  Result.flatMap(applyFilters(query, candidatesFor(query.kind, geometry)), (filtered) =>
    Result.flatMap(orderAndTrim(query, filtered, geometry), (ordered) => {
      const entities = toNonEmpty(ordered)
      return entities === null
        ? Result.fail(loadpathError("SelectorUnresolved", "The query matched nothing.", QUERY_HINT))
        : Result.succeed(entities)
    }),
  )

const resolveQuery = (
  query: Query,
  ctx: ResolveContext,
): Result.Result<NonEmpty<Member>, LoadpathError> =>
  Result.flatMap(runQuery(query, ctx.geometry), (entities) => {
    const members = toNonEmpty(
      entities.flatMap((e) => {
        const member = memberOf(ctx.geometry, e.label, e.faces)
        return member === null ? [] : [member]
      }),
    )
    return members === null
      ? Result.fail(loadpathError("SelectorUnresolved", "The query matched nothing.", QUERY_HINT))
      : Result.succeed(members)
  })

/**
 * A patch resolves to its host face, which must be one flat face the patch lies on: the mesher
 * imprints the patch there, and the solve applies the support or load to the patch alone.
 */
const resolvePatch = (
  patch: Patch,
  ctx: ResolveContext,
): Result.Result<NonEmpty<Member>, LoadpathError> =>
  Result.flatMap(resolveName(patch.on, ctx), (members) => {
    const [member, ...others] = members
    const face = member.faces.length === 1 ? ctx.geometry.faces.get(member.faces[0].id) : undefined
    const placed = others.length === 0 && face !== undefined ? placePatch(patch, face) : null
    if (placed === null)
      return Result.fail(
        patchNeedsFlatFace(
          patch,
          face === undefined || others.length > 0
            ? `"${formatNameSelector(patch.on)}" names ${members.length > 1 || member.faces.length > 1 ? "several faces" : "no face"}`
            : faceName(ctx.geometry.places, face.id),
        ),
      )
    const misfit = patchFit(placed, ctx.geometry)
    return misfit === null ? Result.succeed([member]) : Result.fail(misfit)
  })

/**
 * Resolve a selector to its members (each a hole, boss, named face or single face) against the
 * current geometry and named sets. Fails with closest matches when nothing fits.
 */
export const resolveSelector = (
  selector: TargetSelector,
  ctx: ResolveContext,
): Result.Result<NonEmpty<Member>, LoadpathError> => {
  switch (selector.by) {
    case "patch":
      return resolvePatch(selector.patch, ctx)
    case "name":
      return resolveName(selector, ctx)
    case "names":
      return resolveNames(selector.names, ctx)
    case "faces":
      return resolveFaces(selector.faces, ctx)
    case "query":
      return "op" in selector.query
        ? resolveFaceExpression(selector.query, ctx.geometry)
        : resolveQuery(selector.query, ctx)
  }
}

// ---------------------------------------------------------------------------------------------
// geometry.query

const surfaceMatch = (s: Surface) => {
  switch (s.kind) {
    case "plane":
      return { normal: s.normal }
    case "cylinder":
      return { diameter: 2 * s.radius, axis: s.axis }
    case "cone":
      return { axis: s.axis }
    case "sphere":
      return { diameter: 2 * s.radius }
    case "none":
      return {}
  }
}

const featureMatch = (
  entity: Entity,
  near: Vec3 | undefined,
  drawn: DrawnFaces,
): GeometryMatch => ({
  name: entity.label,
  kind: entity.kind,
  faces: entity.faces,
  area: entity.area,
  centroid: entity.centroid,
  ...surfaceMatch(entity.surface),
  ...(near === undefined ? {} : { distance: distanceTo(entity, near, drawn) }),
})

/** Each body of an assembly by its handle ("body2"); a single part lists none. */
const bodyMatches = (geometry: LoadedGeometry): readonly GeometryMatch[] => {
  const { bodies } = geometry.index
  if (bodies.length < 2) return []
  return bodies.map((b) => ({
    name: b.handle,
    kind: "body",
    faces: b.faces,
    area: b.faces.reduce((sum, id) => sum + (geometry.faces.get(id)?.area ?? 0), 0),
    centroid: b.centroid,
    words: bodyWords(geometry, b.id),
  }))
}

const wordsOf = (words: string | undefined) => (words === undefined ? {} : { words })

/** A hole pattern or pocket as one entity: "bolts1", a pattern of 8 holes. */
const groupEntity = (group: PlaceGroup, geometry: LoadedGeometry): Entity | null => {
  const infos = group.members.flatMap((m) => m.faces.flatMap((id) => geometry.faces.get(id) ?? []))
  const [first, ...rest] = infos
  if (first === undefined) return null
  const area = infos.reduce((sum, f) => sum + f.area, 0)
  return {
    label: group.handle,
    kind: group.members.length > 1 ? "pattern" : "pocket",
    faces: [first.id, ...rest.map((f) => f.id)],
    area,
    centroid: scale(
      infos.reduce<Vec3>((acc, f) => add(acc, scale(f.centroid, f.area)), [0, 0, 0]),
      area > 0 ? 1 / area : 0,
    ),
    bbox: mergeBoxes(
      infos.map((f) => f.bbox),
      first.centroid,
    ),
    surface: NO_SURFACE,
  }
}

const sameFaces = (a: readonly FaceId[], b: readonly FaceId[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id))

/** Describe a resolved member: as its feature when it is one, else as a face or face group. */
const memberEntity = (member: Member, geometry: LoadedGeometry): Entity => {
  const ids = member.faces.map((f) => f.id)
  const feature = featureByName(geometry, member.label)
  if (feature !== undefined && sameFaces(feature.faces, ids))
    return featureEntity(feature, geometry)
  const infos = ids.flatMap((id) => {
    const face = geometry.faces.get(id)
    return face === undefined ? [] : [face]
  })
  const [first, ...rest] = infos
  if (first === undefined) {
    const ref = member.faces[0]
    return {
      label: member.label,
      kind: ref.signature.kind,
      faces: [ref.id],
      area: ref.signature.area,
      centroid: ref.signature.centroid,
      bbox: { min: ref.signature.centroid, max: ref.signature.centroid },
      surface: NO_SURFACE,
    }
  }
  if (rest.length === 0) return { ...faceEntity(first), label: member.label }
  return {
    label: member.label,
    kind: "faces",
    faces: [first.id, ...rest.map((f) => f.id)],
    area: infos.reduce((sum, f) => sum + f.area, 0),
    centroid: first.centroid,
    bbox: mergeBoxes(
      infos.map((f) => f.bbox),
      first.centroid,
    ),
    surface: NO_SURFACE,
  }
}

/**
 * Answer geometry.query: with a target, the matching members with name, area, centroid, normal
 * and diameter; without, every derived feature. Named sets are always listed.
 */
export const queryGeometry = (
  target: Selector | undefined,
  ctx: ResolveContext,
): Result.Result<GeometryQueryResult, LoadpathError> => {
  const namedSets = ctx.selections.map((s) => ({ name: s.name, members: s.target.members.length }))
  if (target === undefined) {
    const { places } = ctx.geometry
    const matches = [
      ...ctx.geometry.features.map((f) => ({
        ...featureMatch(featureEntity(f, ctx.geometry), undefined, ctx.geometry.drawn),
        ...wordsOf(places.features.get(f.name)?.full),
      })),
      ...places.groups.flatMap((g) => {
        const entity = groupEntity(g, ctx.geometry)
        return entity === null
          ? []
          : [{ ...featureMatch(entity, undefined, ctx.geometry.drawn), words: g.words }]
      }),
      ...bodyMatches(ctx.geometry),
    ]
    return Result.succeed({ matches, namedSets })
  }
  const near = target.by === "query" && !("op" in target.query) ? target.query.near : undefined
  return Result.map(resolveSelector(target, ctx), (members) => ({
    matches: members.map((m) =>
      featureMatch(memberEntity(m, ctx.geometry), near, ctx.geometry.drawn),
    ),
    namedSets,
  }))
}
