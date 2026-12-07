import {
  type DirectionRef,
  type FaceId,
  type FaceInfo,
  type Vec3,
  DirectionSchema,
  dot,
  isDirectionRef,
  scale,
  sub,
  vecLength,
  cross,
} from "@loadpath/contracts"
import { directionOnFaces, directionWords, facesPlace } from "@loadpath/study"
import { Result, Schema } from "effect"
import type { StudySnapshot } from "../protocol"
import type { DirectionJson } from "./load-command"
import { type SelectorJson, type Token, facesToTokens, tokenFaces } from "./selection"
import { faceInfoMap, geometryNames, partPlaces } from "./study-view"

/*
 * Load directions in the app: the vector an axis or vector names, and a reference to the part
 * ("normal to", "along") worked out on the snapshot's geometry by the same rule the session uses
 * (`directionOnFaces`), so the open panel's arrow is the one OK will give.
 */

const AXIS: Record<string, Vec3> = {
  "+X": [1, 0, 0],
  "-X": [-1, 0, 0],
  "+Y": [0, 1, 0],
  "-Y": [0, -1, 0],
  "+Z": [0, 0, 1],
  "-Z": [0, 0, -1],
}

/**
 * The unit vector a fixed direction points along: an axis label or a vector. Null for a
 * reference to the part (see {@link draftDirection}) and for a zero vector.
 */
export function directionVector(d: DirectionJson): Vec3 | null {
  if (typeof d === "string") return AXIS[d] ?? null
  if (!Array.isArray(d)) return null
  const v = d as readonly number[]
  const len = Math.hypot(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0)
  return len > 0 ? [(v[0] ?? 0) / len, (v[1] ?? 0) / len, (v[2] ?? 0) / len] : null
}

type Snap = Pick<StudySnapshot, "geometry" | "selections">

/** The faces a selector names on the snapshot; queries are the session's to resolve (none). */
export function selectorFaces(sel: SelectorJson, snap: Snap): FaceId[] {
  if (typeof sel === "string") {
    const named = geometryNames(snap as StudySnapshot).find((n) => n.name === sel)
    return named ? [...named.faces] : /^f\d+$/.test(sel) ? [sel as FaceId] : []
  }
  if ("faces" in sel) return [...sel.faces] as FaceId[]
  if ("names" in sel) return [...new Set(sel.names.flatMap((n) => selectorFaces(n, snap)))]
  return []
}

const decodeDirection = Schema.decodeUnknownResult(DirectionSchema)

/** A reference as written, decoded, with the faces it names on the snapshot. */
function referenceOn(
  d: DirectionJson,
  snap: Snap,
): { readonly ref: DirectionRef; readonly faces: readonly FaceInfo[] } | null {
  if (typeof d === "string" || Array.isArray(d)) return null
  const decoded = decodeDirection(d)
  if (Result.isFailure(decoded) || !isDirectionRef(decoded.success)) return null
  const ref = decoded.success
  const sel: SelectorJson = "normal" in d ? d.normal : "along" in d ? d.along : ""
  const info = faceInfoMap(snap as StudySnapshot)
  const faces = selectorFaces(sel, snap).flatMap((id) => {
    const f = info.get(id)
    return f === undefined ? [] : [f]
  })
  return { ref, faces }
}

/** The direction a reference gives on the snapshot, with its words; null when it gives none. */
export function resolveReference(
  d: DirectionJson,
  snap: Snap,
): { readonly vector: Vec3; readonly words: string } | null {
  const on = referenceOn(d, snap)
  const [first, ...rest] = on?.faces ?? []
  if (on === null || first === undefined) return null
  const places = partPlaces(snap as StudySnapshot)
  const name = (faces: readonly FaceInfo[]) =>
    places === null
      ? "the picked faces"
      : facesPlace(
          places,
          faces.map((f) => f.id),
        )
  const r = directionOnFaces(on.ref, [first, ...rest], name)
  if (Result.isFailure(r)) return null
  // As the study's summary says it: "normal to …, into the part, which is −Z (down)".
  const vector = r.success.direction.vector
  return { vector, words: `${r.success.words}, which is ${directionWords(vector)}` }
}

/**
 * Where a draft load's direction points on the part shown, so the open panel can draw it before
 * OK: axes and vectors as they are, a reference ("normal to", "along") resolved on the
 * snapshot's geometry. Null when it does not resolve.
 */
export function draftDirection(d: DirectionJson, snap: Snap): Vec3 | null {
  return directionVector(d) ?? resolveReference(d, snap)?.vector ?? null
}

/** How far `p` is from where faces `a` and `b` meet, along `a`; Infinity when they meet in no line. */
function edgeDistance(p: Vec3, a: FaceInfo, b: FaceInfo): number {
  if (a.kind !== "plane") return Infinity
  if (b.kind === "plane") {
    const s = vecLength(cross(a.normal, b.normal))
    return s < 0.03 ? Infinity : Math.abs(dot(b.normal, sub(p, b.centroid))) / s
  }
  if (b.kind === "cylinder" && Math.abs(dot(a.normal, b.axis.direction)) < 0.03) {
    const off = sub(p, b.axis.origin)
    const along = dot(off, b.axis.direction)
    const radial = vecLength(sub(off, scale(b.axis.direction, along)))
    return Math.abs(radial - b.radius)
  }
  return Infinity
}

/**
 * What a click picks as a direction's reference. "normal": the face clicked. "along": a hole or
 * boss whole when the face is part of one, a curved face for its axis, else the clicked flat face
 * and the neighbour whose shared straight edge is nearest the click: the edge.
 */
export function referenceTokens(
  by: "normal" | "along",
  face: FaceId,
  at: Vec3,
  snap: StudySnapshot,
): Token[] {
  if (by === "normal") return facesToTokens([face], snap)
  const round = geometryNames(snap).find(
    (n) => n.source === "feature" && /^(hole|boss)\d+$/.test(n.name) && n.faces.includes(face),
  )
  if (round) return [{ kind: "name", name: round.name, faces: round.faces }]
  const info = faceInfoMap(snap)
  const clicked = info.get(face)
  if (clicked === undefined || clicked.kind !== "plane") return facesToTokens([face], snap)
  const nearest = clicked.adjacent
    .flatMap((id) => {
      const other = info.get(id)
      return other === undefined ? [] : [{ id, d: edgeDistance(at, clicked, other) }]
    })
    .filter((n) => Number.isFinite(n.d))
    .toSorted((x, y) => x.d - y.d)[0]
  return facesToTokens(nearest === undefined ? [face] : [face, nearest.id], snap)
}

/** The faces of a picked reference, for highlighting it. */
export const referenceFaces = (tokens: readonly Token[]): FaceId[] => tokenFaces(tokens)
