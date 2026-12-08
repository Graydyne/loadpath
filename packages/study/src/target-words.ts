import { formatNumber, formatPoint } from "@loadpath/contracts"
import type { LoadedGeometry } from "./features"
import type { MatchSignature, Member, NonEmpty } from "./model"
import { facesPlace } from "./places"

/*
 * What a re-matched target was on, in words, for a check and the app to name when the target is
 * lost or waits for confirmation. Never a face id: from the geometry it was set up on when that is
 * still loaded ("the right hole in the base"), else from the faces' stored shape and place.
 */

const AXIS_WORDS: readonly [string, string][] = [
  ["+X", "−X"],
  ["+Y", "−Y"],
  ["+Z", "−Z"],
]

const facing = (normal: readonly number[]): string => {
  const axis = [0, 1, 2].find((i) => Math.abs(normal[i] ?? 0) > 0.999)
  if (axis === undefined) return "a slanted flat face"
  const [plus, minus] = AXIS_WORDS[axis] ?? ["", ""]
  return `a flat face facing ${(normal[axis] ?? 0) > 0 ? plus : minus}`
}

const shapeWords = (s: MatchSignature): string => {
  switch (s.kind) {
    case "plane":
      return facing(s.normal)
    case "cylinder":
      return `a ${formatNumber(2 * s.radius, 3)} mm round face`
    case "sphere":
      return `a ${formatNumber(2 * s.radius, 3)} mm spherical face`
    case "cone":
    case "torus":
    case "bspline":
    case "other":
      return `a ${s.kind} face`
  }
}

/** Words for one member from its stored signatures: "a 6.5 mm round face at (45, 25, 2.5) mm". */
const memberWords = (member: Member): string => {
  const [first] = member.faces
  const area = member.faces.reduce((sum, f) => sum + f.signature.area, 0)
  const centroid = member.faces
    .reduce(
      (acc, f) => acc.map((c, i) => c + (f.signature.centroid[i] ?? 0) * f.signature.area),
      [0, 0, 0],
    )
    .map((c) => (area > 0 ? c / area : 0))
  return `${shapeWords(first.signature)} at ${formatPoint(area > 0 ? centroid : first.signature.centroid)}`
}

/** What `members` were on, from their stored signatures alone. */
export const wasOfMembers = (members: NonEmpty<Member>): string => {
  const said = members.map(memberWords)
  return said.length <= 2
    ? said.join(" and ")
    : `${said.slice(0, 2).join(", ")} and ${said.length - 2} more`
}

/** What `members` were on, in the words of `previous`, the geometry they were set up on, if loaded. */
export const wasOf = (members: NonEmpty<Member>, previous: LoadedGeometry | null): string => {
  if (previous === null) return wasOfMembers(members)
  const refs = members.flatMap((m) => m.faces)
  // The previous part must still have these very faces: a stale reference falls back to shapes.
  return refs.every((f) => previous.faces.get(f.id)?.fingerprint === f.fingerprint)
    ? facesPlace(
        previous.places,
        refs.map((f) => f.id),
      )
    : wasOfMembers(members)
}
