import {
  type FaceExpression,
  type FaceId,
  type FaceInfo,
  type GrammarAxis,
  type LoadpathError,
  formatCoordinate as mm,
  formatFaceExpression,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import { type LoadedGeometry, faceRefOf } from "./features"
import type { Member, NonEmpty } from "./model"

/*
 * Resolve a CadQuery-style face expression (parsed in @loadpath/contracts) against the face
 * topology. As in CadQuery, every term filters the whole part on its own and "and"/"or"/"not"
 * combine the sets. Directions are within 5° (as a query's "normal"); centre levels are grouped
 * within the geometry's length tolerance, as CadQuery groups them within 1e-4.
 *
 * The result is grouped into members the way people name them: a hole or boss whose faces are all
 * selected is one member under its feature name; every other face is its own member (sentences
 * describe those in place words, never by id).
 */

const AXIS_INDEX: Readonly<Record<GrammarAxis, 0 | 1 | 2>> = { X: 0, Y: 1, Z: 2 }
const COS_5 = Math.cos((5 * Math.PI) / 180)
const SIN_5 = Math.sin((5 * Math.PI) / 180)

/** Component of a unit vector along an axis; vectors here are normalised by the importer. */
const along = (v: readonly number[], axis: GrammarAxis): number => {
  const length = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0)
  return length === 0 ? 0 : (v[AXIS_INDEX[axis]] ?? 0) / length
}

const isPlane = (f: FaceInfo): f is FaceInfo & { readonly normal: readonly number[] } =>
  f.kind === "plane" && f.normal !== undefined

const axisOf = (f: FaceInfo) =>
  (f.kind === "cylinder" || f.kind === "cone") && f.axis !== undefined ? f.axis.direction : null

const parallel = (f: FaceInfo, axis: GrammarAxis): boolean => {
  if (isPlane(f)) return Math.abs(along(f.normal, axis)) >= COS_5
  const a = axisOf(f)
  return a !== null && Math.abs(along(a, axis)) >= COS_5
}

const perpendicular = (f: FaceInfo, axis: GrammarAxis): boolean => {
  if (isPlane(f)) return Math.abs(along(f.normal, axis)) <= SIN_5
  const a = axisOf(f)
  return a !== null && Math.abs(along(a, axis)) <= SIN_5
}

/** Faces grouped by centre level along an axis, lowest level first. */
const levels = (
  faces: readonly FaceInfo[],
  axis: GrammarAxis,
  tol: number,
): readonly (readonly FaceInfo[])[] => {
  const i = AXIS_INDEX[axis]
  const sorted = faces.toSorted((a, b) => a.centroid[i] - b.centroid[i])
  const groups: FaceInfo[][] = []
  let start = Number.NEGATIVE_INFINITY
  for (const face of sorted) {
    const last = groups.at(-1)
    if (last !== undefined && face.centroid[i] - start <= tol) last.push(face)
    else {
      groups.push([face])
      start = face.centroid[i]
    }
  }
  return groups
}

type Evaluated = Result.Result<ReadonlySet<FaceId>, LoadpathError>

const ids = (faces: readonly FaceInfo[]): ReadonlySet<FaceId> => new Set(faces.map((f) => f.id))

const extreme = (
  e: Extract<FaceExpression, { readonly op: "max" | "min" }>,
  geometry: LoadedGeometry,
): Evaluated => {
  const tol = Math.max(1e-4 * geometry.diagonal, 1e-6)
  const all = geometry.index.faces
  if (e.index === null) {
    const grouped = levels(all, e.axis, tol)
    return Result.succeed(ids((e.op === "max" ? grouped.at(-1) : grouped[0]) ?? []))
  }
  // CadQuery's DirectionNthSelector: planar faces normal to the axis, by level, ascending for ">"
  // and descending for "<"; a negative index counts from the end.
  const grouped = levels(
    all.filter(isPlane).filter((f) => parallel(f, e.axis)),
    e.axis,
    tol,
  )
  const ordered = e.op === "max" ? grouped : grouped.toReversed()
  const picked = ordered.at(e.index)
  if (picked === undefined || e.index >= ordered.length || e.index < -ordered.length) {
    const i = AXIS_INDEX[e.axis]
    const at = ordered.map((g) => mm(g[0]?.centroid[i] ?? 0)).join(", ")
    const text = formatFaceExpression(e)
    return Result.fail(
      loadpathError(
        "SelectorUnresolved",
        `"${text}" asks for level ${e.index}, but the planar faces normal to ${e.axis} sit at ${ordered.length} level${ordered.length === 1 ? "" : "s"}${ordered.length === 0 ? "" : ` (${e.axis.toLowerCase()} = ${at} mm, in that order)`}.`,
        ordered.length === 0
          ? `Use "${e.op === "max" ? ">" : "<"}${e.axis}" (no index), which looks at every face.`
          : `Use an index from ${-ordered.length} to ${ordered.length - 1}.`,
      ),
    )
  }
  return Result.succeed(ids(picked))
}

const evaluate = (e: FaceExpression, geometry: LoadedGeometry): Evaluated => {
  const faces = geometry.index.faces
  switch (e.op) {
    case "max":
    case "min":
      return extreme(e, geometry)
    case "facing": {
      const sign = e.sign === "+" ? 1 : -1
      return Result.succeed(
        ids(faces.filter((f) => isPlane(f) && sign * along(f.normal, e.axis) >= COS_5)),
      )
    }
    case "parallel":
      return Result.succeed(ids(faces.filter((f) => parallel(f, e.axis))))
    case "perpendicular":
      return Result.succeed(ids(faces.filter((f) => perpendicular(f, e.axis))))
    case "type":
      return Result.succeed(ids(faces.filter((f) => f.kind === e.kind)))
    case "not":
      return Result.map(evaluate(e.operand, geometry), (inner) =>
        ids(faces.filter((f) => !inner.has(f.id))),
      )
    case "and":
    case "or": {
      const sets: ReadonlySet<FaceId>[] = []
      for (const operand of e.operands) {
        const r = evaluate(operand, geometry)
        if (Result.isFailure(r)) return r
        sets.push(r.success)
      }
      const keep =
        e.op === "and"
          ? (id: FaceId) => sets.every((s) => s.has(id))
          : (id: FaceId) => sets.some((s) => s.has(id))
      return Result.succeed(ids(faces.filter((f) => keep(f.id))))
    }
  }
}

/** Each plain term with how many faces it matches on its own, for a diagnosis. */
const termCounts = (e: FaceExpression, geometry: LoadedGeometry): readonly string[] => {
  if (e.op === "and" || e.op === "or") return e.operands.flatMap((o) => termCounts(o, geometry))
  if (e.op === "not") return termCounts(e.operand, geometry)
  const r = evaluate(e, geometry)
  const n = Result.isSuccess(r) ? r.success.size : 0
  return [`"${formatFaceExpression(e)}" matches ${n} face${n === 1 ? "" : "s"}`]
}

/** Group selected faces into members: whole holes and bosses by name, other faces alone. */
const toMembers = (selected: ReadonlySet<FaceId>, geometry: LoadedGeometry): Member[] => {
  const members: Member[] = []
  const covered = new Set<FaceId>()
  for (const feature of geometry.features) {
    if (feature.kind === "planar" || !feature.faces.every((id) => selected.has(id))) continue
    const refs = feature.faces.flatMap((id) => {
      const face = geometry.faces.get(id)
      return face === undefined ? [] : [faceRefOf(face)]
    })
    const [first, ...rest] = refs
    if (first === undefined) continue
    members.push({ label: feature.name, faces: [first, ...rest] })
    for (const id of feature.faces) covered.add(id)
  }
  for (const face of geometry.index.faces) {
    if (selected.has(face.id) && !covered.has(face.id))
      members.push({ label: face.id, faces: [faceRefOf(face)] })
  }
  return members
}

export const resolveFaceExpression = (
  expression: FaceExpression,
  geometry: LoadedGeometry,
): Result.Result<NonEmpty<Member>, LoadpathError> =>
  Result.flatMap(evaluate(expression, geometry), (selected) => {
    const [first, ...rest] = toMembers(selected, geometry)
    if (first !== undefined) return Result.succeed([first, ...rest])
    const text = formatFaceExpression(expression)
    const counts = termCounts(expression, geometry)
    return Result.fail(
      loadpathError(
        "SelectorUnresolved",
        `"${text}" matched no faces${counts.length > 1 ? `: ${counts.join(", ")}` : ""}.`,
        'Loosen the expression, or run {"cmd": "geometry.query"} to see the holes, bosses and named faces.',
      ),
    )
  })
