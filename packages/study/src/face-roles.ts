import type { FaceId, FaceInfo, Vec3 } from "@loadpath/contracts"
import { formatCoordinate as mm, formatPoint as point } from "@loadpath/contracts"
import { positionWords } from "./feature-words"
import { type Plate, axisOf, signed, vec3 } from "./plates"

/*
 * The role a face plays and its words: on a plate, a boss, in a pocket, or a fillet between
 * features ("the front R20 mm fillet where the beam meets the small boss").
 */

export interface FaceRole {
  readonly words: string
  readonly plate: Plate | null
  /** True for fillets and rounds: an edge along one is named after the blend itself. */
  readonly blend?: true
  /** The feature the face is part of, when it is one: "the large boss", "the pocket next to …". */
  readonly owner?: string
  /** Set on pocket faces: an edge out of the pocket is its rim. */
  readonly pocket?: string
}

export const unique = (words: readonly string[]) => [...new Set(words)].toSorted()

/** A boss's end face: "the top of the large boss", "the +X end of the left boss". */
export const endWords = (normal: Vec3, boss: string): string => {
  const a = axisOf(normal)
  if (a === null) return `an end of ${boss}`
  if (a.axis === 2) return `the ${a.sign > 0 ? "top" : "underside"} of ${boss}`
  return `the ${signed(a.axis, a.sign)} end of ${boss}`
}

/** A face of a pocket: its floor, the fillet around the floor, a corner or a side. */
export const pocketRole = (face: FaceInfo, floor: readonly FaceId[], pocket: string): FaceRole => {
  const role = (words: string, blend: boolean): FaceRole => ({
    words,
    plate: null,
    owner: pocket,
    pocket,
    ...(blend ? { blend: true as const } : {}),
  })
  if (floor.includes(face.id)) return role(`the floor of ${pocket}`, false)
  if (face.kind !== "plane" && face.adjacent.some((n) => floor.includes(n)))
    return role(`the fillet around the floor of ${pocket}`, true)
  if (face.kind === "cylinder" && face.concave) return role(`a corner of ${pocket}`, true)
  return role(`a side of ${pocket}`, false)
}

/** What a face no feature owns touches: two named things, one feature, or nothing with a name. */
export type Joins =
  | { readonly kind: "two"; readonly a: string; readonly b: string }
  | { readonly kind: "one"; readonly of: string }
  | { readonly kind: "none"; readonly at: string }

/**
 * Words for a face none of the features owns: a fillet, rounded edge or curved face, said by what
 * it joins ("the R20 mm fillet where the beam meets the small boss"), else where it is.
 */
export const blendWords = (
  face: FaceInfo,
  joins: Joins,
): { readonly words: string; readonly blend: boolean } => {
  const where = joins.kind === "two" ? ` where ${joins.a} meets ${joins.b}` : null
  const at = joins.kind === "none" ? ` at ${joins.at}` : null
  const of = joins.kind === "one" ? joins.of : null
  switch (face.kind) {
    case "cylinder": {
      const r = `R${mm(face.radius)} mm`
      const what = face.concave ? "fillet" : "rounded edge"
      const rest = where ?? at ?? (of === null ? "" : face.concave ? ` in ${of}` : ` of ${of}`)
      return { words: `the ${r} ${what}${rest}`, blend: true }
    }
    case "torus":
      return {
        words:
          where !== null
            ? `the fillet${where}`
            : of !== null
              ? `the rounded edge of ${of}`
              : `the curved face${at ?? ""}`,
        blend: at === null,
      }
    case "plane":
      return {
        words: `the sloped face${where ?? at ?? ` at ${point(face.centroid)}`}`,
        blend: false,
      }
    case "cone":
    case "sphere":
    case "bspline":
    case "other":
      return {
        words: `the curved face${where ?? at ?? ` at ${point(face.centroid)}`}`,
        blend: false,
      }
  }
}

/**
 * Two fillets between the same features read the same ("the R20 mm fillet where the beam meets
 * the small boss"): each separate one gets where it is ("the front …"). Pieces of one fillet,
 * which touch, stay one.
 */
export const tellTwinsApart = (
  blends: readonly FaceId[],
  roles: Map<FaceId, FaceRole>,
  byId: ReadonlyMap<FaceId, FaceInfo>,
): void => {
  const byWords = new Map<string, FaceId[]>()
  for (const id of blends) {
    const w = roles.get(id)?.words
    if (w !== undefined) byWords.set(w, [...(byWords.get(w) ?? []), id])
  }
  for (const [words, ids] of byWords) {
    // Faces that touch are pieces of one fillet.
    const pieces: FaceId[][] = []
    for (const id of ids) {
      const near = pieces.filter((p) => p.some((q) => byId.get(q)?.adjacent.includes(id)))
      const merged = [id, ...near.flat()]
      for (const p of near) pieces.splice(pieces.indexOf(p), 1)
      pieces.push(merged)
    }
    if (pieces.length < 2 || pieces.length > 3) continue
    const where = positionWords(
      pieces.map((p) => {
        const fs = p.flatMap((id) => byId.get(id) ?? [])
        const area = fs.reduce((sum, f) => sum + f.area, 0) || 1
        return vec3((i) => fs.reduce((sum, f) => sum + f.centroid[i] * f.area, 0) / area)
      }),
    )
    pieces.forEach((p, i) => {
      for (const id of p) {
        const role = roles.get(id)
        if (role !== undefined)
          roles.set(id, { ...role, words: words.replace(/^the /, `the ${where[i] ?? ""} `) })
      }
    })
  }
}
