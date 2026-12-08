import type { ClipNormal, PlacedClip } from "./commands"
import { formatNumber, formatPoint, formatVector } from "./format"
import { type FaceInfo, type Vec3, dot } from "./geometry"

/*
 * A section in words, one wording for every place that names one: the caption both renderers
 * draw ("Section through the weakest spot, across y"), view.set's reply and the app's panel.
 */

const isAxis = (n: PlacedClip["normal"]): n is Exclude<PlacedClip["normal"], readonly number[]> =>
  typeof n === "string"

/** "x", "y" or "z" for an axis normal; null for a vector. */
export const sectionAxis = (clip: Pick<PlacedClip, "normal">): "x" | "y" | "z" | null =>
  isAxis(clip.normal) ? AXIS_LETTER[clip.normal] : null

const AXIS_LETTER: { readonly [N in ClipNormal]: "x" | "y" | "z" } = {
  "+X": "x",
  "-X": "x",
  "+Y": "y",
  "-Y": "y",
  "+Z": "z",
  "-Z": "z",
}

/** Where the plane passes: "at z = 10 mm", "through the weakest spot, across y". */
export const sectionPlace = (clip: PlacedClip): string => {
  const axis = sectionAxis(clip)
  const across = axis === null ? "" : `, across ${axis}`
  if (clip.through !== undefined)
    return `through ${clip.label ?? formatPoint(clip.through)}${across}`
  if (clip.at !== undefined && axis !== null) return `at ${axis} = ${formatNumber(clip.at)} mm`
  return `through the middle of the part${across}`
}

/** Which way the cut face looks: "+Z", or a direction "(0.71, 0, 0.71)". */
export const sectionFacing = (clip: Pick<PlacedClip, "normal">): string =>
  isAxis(clip.normal) ? clip.normal : formatVector(clip.normal)

/** The caption under a section picture: "Section at z = 10 mm". */
export const sectionCaptionText = (clip: PlacedClip): string => `Section ${sectionPlace(clip)}`

/**
 * The plane a section through some faces takes when no normal is given: their shared outward
 * normal, through their area-weighted centre. Null unless every face is flat and they all face
 * the same way. The session (a selector) and the app (picked faces) both place it with this.
 */
export const flatFacesPlane = (
  faces: readonly FaceInfo[],
): { readonly normal: Vec3; readonly through: Vec3 } | null => {
  let normal: Vec3 | null = null
  let area = 0
  const sum = [0, 0, 0]
  for (const f of faces) {
    if (f.kind !== "plane") return null
    if (normal !== null && dot(normal, f.normal) < 1 - 1e-6) return null
    normal = f.normal
    area += f.area
    for (let k = 0; k < 3; k++) sum[k] = (sum[k] ?? 0) + (f.centroid[k] ?? 0) * f.area
  }
  if (normal === null || !(area > 0)) return null
  return { normal, through: [(sum[0] ?? 0) / area, (sum[1] ?? 0) / area, (sum[2] ?? 0) / area] }
}
